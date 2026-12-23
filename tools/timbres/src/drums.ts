import { join } from "node:path";
import { DRUMS, type DrumId } from "@songdev/core";
import { reverberate } from "@songdev/web/dsp";
import { KIT_LEVEL, KITS, LAYERS, TAKES, type KitId } from "@songdev/web/kits";
import { findOnset, type Channels, type Pack } from "@songdev/web/pack";
import { loudness } from "./measure.ts";
import { REPOS, type Repo } from "./sources.ts";
import { decode, encode, fadeEnd, highpass, RATE, scale } from "./takes.ts";

/** Uma peça da bateria: cada batida é a soma dos microfones que a gravaram ao mesmo tempo. */
interface Piece {
  repo: Repo;
  /** Caminho com {mic} e {hit}. */
  file: string;
  /** Volume de cada microfone. */
  mics: Record<string, number>;
  /** As gravações de cada camada, da fraca à forte. */
  hits: readonly (readonly string[])[];
  seconds: number;
  /** Corte dos graves que a sala e o pedal trazem, em Hz. */
  above: number;
  /** Sala somada, para coleções gravadas em estúdio seco. */
  room?: { seconds: number; amount: number };
}
type Drums = Record<DrumId, Piece>;

const three = (layers: readonly number[]) => layers.map((v) => [1, 2, 3].map((r) => `vl${v}_rr${r}`));
const JAZZ = "Samples/{mic}";
const virtuosity = (file: string, more: Omit<Piece, "repo" | "file">): Piece => ({ repo: "jazzdrums", file: `${JAZZ}/${file}.flac`, ...more });
const rusty = (file: string, more: Omit<Piece, "repo" | "file">): Piece => ({ repo: "bigdrums", file: `Samples/${file}.flac`, ...more });
const claps = (room?: Piece["room"]): Piece => ({ repo: "vcsl", file: "Idiophones/Struck Idiophones/Claps/Clap_{hit}.wav", mics: { "": 1 }, hits: [["rr1", "rr2", "rr3"], ["rr4", "rr5", "rr6"], ["rr3", "rr1", "rr2"]], seconds: 0.45, above: 150, ...(room && { room }) });
const GARAGE = { seconds: 0.55, amount: 0.22 };

export const DRUM_SOURCES: Partial<Record<KitId, Drums>> = {
  acoustic_kit: {
    kick: virtuosity("kick/{mic}_kick_snon_{hit}", { mics: { kickmic: 1, oh: 2, room: 1 }, hits: three([2, 3, 4]), seconds: 0.9, above: 35 }),
    snare: virtuosity("snare/{mic}_snare_center_{hit}", { mics: { snaremic: 1, oh: 1, room: 0.3 }, hits: [["vl8", "vl9", "vl10"], ["vl18", "vl19", "vl20"], ["vl30", "vl31", "vl32"]], seconds: 0.8, above: 90 }),
    hihat_closed: virtuosity("hh/{mic}_hh_closed_{hit}", { mics: { oh: 1, snaremic: 0.4, room: 0.2 }, hits: three([2, 3, 4]), seconds: 0.4, above: 250 }),
    hihat_open: virtuosity("hh/{mic}_hh_open_{hit}", { mics: { oh: 1, snaremic: 0.4, room: 0.2 }, hits: three([2, 3, 4]), seconds: 1.8, above: 250 }),
    clap: claps(),
    tom: virtuosity("ltom/{mic}_ltom_center_{hit}", { mics: { oh: 1, mid: 0.4, room: 0.25 }, hits: [["vl6", "vl7", "vl8"], ["vl10", "vl11", "vl12"], ["vl14", "vl15", "vl16"]], seconds: 1.6, above: 50 }),
  },
  rock_kit: {
    kick: rusty("kick_24/kick/{mic}/k_{hit}", { mics: { kick: 1, oh: 0.5, sn: 1.5 }, hits: three([5, 9, 13]), seconds: 0.8, above: 50, room: GARAGE }),
    snare: rusty("snare_14/center/{mic}/sn_center_{hit}", { mics: { top: 1, btm: 0.5, oh: 0.8 }, hits: three([4, 7, 10]), seconds: 0.9, above: 90, room: GARAGE }),
    hihat_closed: rusty("hihat_14/cl/{mic}/ht_cl_{hit}", { mics: { cl: 1, oh: 0.8 }, hits: three([2, 4, 6]), seconds: 0.5, above: 250 }),
    hihat_open: rusty("hihat_14/open/{mic}/ht_open_{hit}", { mics: { cl: 1, oh: 0.8 }, hits: three([2, 4, 6]), seconds: 2, above: 250 }),
    clap: claps(GARAGE),
    tom: rusty("tom_15/center/{mic}/t15_{hit}", { mics: { cl: 1, oh: 0.8, sn: 0.4 }, hits: three([3, 5, 7]), seconds: 1.4, above: 45, room: GARAGE }),
  },
};

const PEAK = 0.7;
/** Até onde vai o ataque de uma batida forte, já com o volume da peça no kit. Bateria crua passaria do dobro, e estouraria a mistura. */
const CEILING = 1.8;
/** O fim apaga ao longo desta parte do som: prato aberto não acaba de repente. */
const FADE = 0.45;

function open(folder: string, piece: Piece, hit: string): Channels {
  const mics = Object.entries(piece.mics).map(([mic, gain]) => ({ gain, sound: decode(join(folder, REPOS[piece.repo].folder, piece.file.replaceAll("{mic}", mic).replace("{hit}", hit))) }));
  // Sem alinhar os microfones: o atraso entre eles é o tamanho da sala.
  const long = Math.max(...mics.map(({ sound }) => sound[0]!.length));
  const mixed = [0, 1].map((c) => {
    const out = new Float32Array(long);
    for (const { gain, sound } of mics) sound[Math.min(c, sound.length - 1)]!.forEach((v, i) => { out[i]! += v * gain; });
    return highpass(out, piece.above);
  });
  const { start } = findOnset(mixed, RATE);
  const kept = mixed.map((x) => x.slice(start, start + Math.round(piece.seconds * RATE)));
  if (piece.room) for (const x of kept) reverberate(x, RATE, piece.room.seconds, piece.room.amount);
  fadeEnd(kept, (kept[0]!.length / RATE) * FADE);
  return kept;
}

const peakOf = (channels: Channels) => channels.reduce((max, x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), max), 0);
/** Volume percebido em uma janela cheia, mesmo de um som mais curto que ela. */
const loudnessOf = (channels: Channels) => loudness(channels.map((x) => { const out = new Float32Array(Math.max(x.length, RATE)); out.set(x); return out; }), RATE);

const LIMIT = { ahead: 0.0015, release: 0.03 };
/** Segura o que passa do teto: abaixa um pouco antes do pico e solta logo depois, nos dois lados por igual. */
export function limit(channels: Channels, ceiling: number): Channels {
  const size = channels[0]!.length, ahead = Math.round(LIMIT.ahead * RATE), back = Math.exp(-1 / (LIMIT.release * RATE));
  const needed = Float32Array.from({ length: size }, (_, i) => Math.min(1, ceiling / Math.max(...channels.map((x) => Math.abs(x[i]!)), 1e-9)));
  // O menor ganho pedido logo à frente, alisado pela mesma distância, para não estalar.
  const lowest = needed.map((_, i) => { let low = 1; for (let k = i; k < Math.min(size, i + ahead); k++) low = Math.min(low, needed[k]!); return low; });
  const held = new Float32Array(size);
  let now = 1;
  for (let i = 0; i < size; i++) { now = Math.min(lowest[i]!, 1 - (1 - now) * back); held[i] = now; }
  let sum = ahead;
  const smooth = held.map((g, i) => { sum += g - (i >= ahead ? held[i - ahead]! : 1); return sum / ahead; });
  return channels.map((x) => x.map((v, i) => v * smooth[i]!));
}

/** Abaixa só os ataques, até o som caber no teto quando tocar no volume pedido. */
function tame(sound: Channels, wanted: number, ceiling: number): Channels {
  const top = peakOf(sound), over = (x: Channels) => (peakOf(x) * wanted) / loudnessOf(x) > ceiling;
  if (!over(sound)) return sound;
  let low = 0.05, high = 1;
  for (let i = 0; i < 8; i++) { const middle = Math.sqrt(low * high); if (over(limit(sound, top * middle))) high = middle; else low = middle; }
  return limit(sound, top * low);
}

/** O arquivo de um kit: cada batida no lugar que `kitSlot` procura, com o ganho que a deixa no volume da peça calculada. */
export function buildKit(folder: string, kit: KitId, drums: Drums): { pack: Pack; report: string } {
  const notes: Pack["notes"] = [], peaks: string[] = [];
  DRUMS.forEach((drum, d) => {
    const piece = drums[drum], computed = [KITS[kit][drum](RATE)], wanted = loudnessOf(computed);
    const tops: number[] = [], cuts: number[] = [];
    piece.hits.forEach((hits, layer) => hits.forEach((hit, take) => {
      const raw = open(folder, piece, hit), sound = tame(raw, wanted, CEILING / KIT_LEVEL[kit][drum]);
      const { bytes, heard } = encode(scale(sound, PEAK / peakOf(sound)), 4);
      const { start } = findOnset(heard, RATE);
      const gain = wanted / loudnessOf(heard.map((x) => x.slice(start)));
      tops.push((peakOf(raw) * wanted * KIT_LEVEL[kit][drum]) / loudnessOf(raw)); cuts.push(20 * Math.log10(peakOf(sound) / peakOf(raw)));
      notes.push({ midi: (d * LAYERS.length + layer) * TAKES + take, cents: 0, gain: Number(gain.toFixed(3)), loop: null, slope: 0, audio: bytes });
    }));
    peaks.push(`${drum} ${Math.max(...tops).toFixed(1)} (${Math.min(...cuts).toFixed(1)} dB)`);
  });
  const sources = [...new Set(Object.values(drums).map(({ repo, file }) => `${REPOS[repo].folder}/${file.split("/{")[0]}`))];
  return { pack: { source: sources.join(" + "), held: false, notes }, report: `${notes.length} batidas, ataque cru no volume do kit, e quanto foi abaixado: ${peaks.join(", ")}` };
}
