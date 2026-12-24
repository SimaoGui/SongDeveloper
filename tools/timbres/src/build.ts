/**
 * Monta os arquivos de apps/web/public/timbres a partir das coleções de gravações, com o ffmpeg:
 *   npm run timbres -- pasta/das/colecoes [timbre ...]
 * O README desta pasta diz o que baixar. Só é usado para refazer os timbres; instalar e montar o app não passa por aqui.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findOnset, writePack, type Channels, type Pack } from "@songdev/web/pack";
import type { KitId } from "@songdev/web/kits";
import type { TimbreId } from "@songdev/core";
import { buildKit, DRUM_SOURCES } from "./drums.ts";
import { centsOff, findLoop, loudness } from "./measure.ts";
import { REPOS, SOURCES, STEP, type Source } from "./sources.ts";
import { decode, encode, fadeEnd, mix, openTake, RATE, scale, takesOf, thin } from "./takes.ts";

const LOUDNESS = 0.1;
/** Volume com que a nota entra no MP3: alto o bastante para o codificador não jogar fora o que é fraco. */
const PEAK = 0.7;
const FADE = { ringing: 1.2, held: 0.05 };
const OUT = fileURLToPath(new URL("../../../apps/web/public/timbres/", import.meta.url));

const round = (x: number, digits: number) => Number(x.toFixed(digits));
const fromAttack = (whole: Channels): Channels => { const { start } = findOnset(whole, RATE); return whole.map((x) => x.slice(start)); };
/** Quase toda nota de uma música é curta, então vale a afinação do começo. No grave é preciso ouvir mais para saber. */
const HEARD = { low: 48, seconds: [3, 1.6] } as const;
const centsFrom = (channels: Channels, midi: number) => centsOff(channels.map((x) => x.subarray(0, Math.round(RATE * HEARD.seconds[midi < HEARD.low ? 0 : 1]))), RATE, midi, Math.round(RATE * 0.05));

/** Cada nota do timbre, já como MP3, e o som que se ouve ao abri-lo. */
function* notesOf(folder: string, source: Source): Generator<{ midi: number; bytes: Uint8Array<ArrayBuffer>; heard: Channels }> {
  const layers = source.layers.map((layer) => ({ layer, takes: takesOf(folder, layer, source) }));
  if (source.asIs) {
    for (const { midi, path } of layers.flatMap(({ takes }) => takes)) {
      if (midi >= source.from && midi <= source.to && (midi - source.from) % STEP === 0) yield { midi, bytes: new Uint8Array(readFileSync(path)), heard: decode(path) };
    }
    return;
  }
  const finish = (midi: number, sound: Channels) => {
    fadeEnd(sound, source.held || source.loop ? FADE.held : FADE.ringing);
    const top = sound.reduce((max, x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), max), 0);
    return { midi, ...encode(scale(sound, PEAK / top), 5) };
  };
  if (source.together) {
    for (let midi = source.from; midi <= source.to; midi += STEP) yield finish(midi, mix(midi, layers, source, centsFrom));
    return;
  }
  const takes = layers.flatMap(({ layer, takes: own }) => own.filter(({ midi }) => midi >= (layer.from ?? source.from) && midi <= (layer.to ?? source.to)));
  for (const take of thin(takes.sort((a, b) => a.midi - b.midi))) yield finish(take.midi, openTake(take, source));
}

function build(folder: string, source: Source): { pack: Pack; report: string } {
  const likeness: number[] = [];
  const notes: Pack["notes"] = [];
  for (const { midi, bytes, heard } of notesOf(folder, source)) {
    const channels = fromAttack(heard);
    const loud = loudness(channels, RATE);
    // Algumas notas do FluidR3 vieram mudas; a vizinha cobre o lugar delas.
    if (loud < 1e-3) { console.warn(`  nota ${midi} muda, deixada de fora`); continue; }
    const loop = source.held || source.loop ? findLoop(channels, RATE) : null;
    if (loop) likeness.push(loop.likeness);
    notes.push({
      midi, cents: source.tuned || source.together ? 0 : round(centsFrom(channels, midi), 1), gain: round(LOUDNESS / loud, 3),
      loop: loop?.loop ? [round(loop.loop[0], 5), round(loop.loop[1], 5)] as const : null, slope: round(loop?.slope ?? 0, 3), audio: bytes,
    });
  }
  const cents = notes.map((n) => n.cents), gaps = notes.slice(1).map((n, i) => n.midi - notes[i]!.midi);
  return {
    pack: { source: [...new Set(source.layers.map(({ repo, dir }) => `${REPOS[repo].folder}/${dir}`))].join(" + "), held: source.held ?? false, notes },
    report: `${notes.length} notas de ${notes[0]!.midi} a ${notes.at(-1)!.midi}, vão máximo ${Math.max(...gaps)}, ${likeness.length} com repetição (semelhança mínima ${Math.min(...likeness, 1).toFixed(2)}), desvio de ${Math.min(...cents)} a ${Math.max(...cents)} cents`,
  };
}

const [folder, ...only] = process.argv.slice(2);
if (!folder) throw new Error("Diga onde estão as coleções: npm run timbres -- pasta [timbre ...]");
mkdirSync(OUT, { recursive: true });
let total = 0;
const all: [string, () => { pack: Pack; report: string }][] = [
  ...(Object.entries(SOURCES) as [TimbreId, Source][]).map(([id, source]) => [id, () => build(resolve(folder), source)] as [string, () => ReturnType<typeof build>]),
  ...(Object.entries(DRUM_SOURCES) as [KitId, NonNullable<(typeof DRUM_SOURCES)[KitId]>][]).map(([id, drums]) => [id, () => buildKit(resolve(folder), id, drums)] as [string, () => ReturnType<typeof build>]),
];
for (const [id, make] of all) {
  if (only.length > 0 && !only.includes(id)) continue;
  const { pack, report } = make();
  const file = writePack(pack);
  writeFileSync(join(OUT, `${id}.bin`), file);
  total += file.length;
  console.log(`${id}: ${(file.length / 1024).toFixed(0)} KB, ${report}`);
}
console.log(`total: ${(total / 1024 / 1024).toFixed(1)} MB`);
