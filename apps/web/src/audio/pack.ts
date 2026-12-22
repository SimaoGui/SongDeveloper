/**
 * Um arquivo por timbre: "SDT1", o tamanho do cabeçalho, o cabeçalho em JSON e os MP3 das notas, um atrás do outro.
 * Quem grava é tools/timbres. Aqui ficam o formato e o preparo de cada nota, iguais no navegador, no Node e nos testes.
 */
export interface Recording {
  midi: number;
  /** Quanto a gravação está acima da nota, em centésimos de semitom. */
  cents: number;
  /** Leva a gravação ao mesmo volume das outras. */
  gain: number;
  /** Trecho que se repete em notas longas, em segundos desde o ataque. */
  loop: readonly [start: number, end: number] | null;
  /** Queda natural do som no trecho, em nepers por segundo. */
  slope: number;
}
export interface Pack {
  /** De onde veio, para quem abrir o arquivo saber. */
  source: string;
  /** Som que se mantém enquanto a tecla está presa, como o órgão. */
  held: boolean;
  notes: (Recording & { audio: Uint8Array<ArrayBuffer> })[];
}
export type Channels = Float32Array<ArrayBuffer>[];

const MAGIC = "SDT1";

export function writePack({ notes, ...about }: Pack): Uint8Array<ArrayBuffer> {
  const header = new TextEncoder().encode(JSON.stringify({ ...about, notes: notes.map(({ audio, ...note }) => ({ ...note, bytes: audio.length })) }));
  const out = new Uint8Array(8 + header.length + notes.reduce((sum, { audio }) => sum + audio.length, 0));
  out.set(new TextEncoder().encode(MAGIC));
  new DataView(out.buffer).setUint32(4, header.length, true);
  out.set(header, 8);
  let at = 8 + header.length;
  for (const { audio } of notes) { out.set(audio, at); at += audio.length; }
  return out;
}

export function readPack(file: ArrayBuffer): Pack {
  const bytes = new Uint8Array(file);
  // Um servidor de página única responde com o index.html quando o arquivo falta.
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== MAGIC) throw new Error("não é um arquivo de timbre");
  let at = 8 + new DataView(file).getUint32(4, true);
  const { notes, ...about } = JSON.parse(new TextDecoder().decode(bytes.subarray(8, at))) as Omit<Pack, "notes"> & { notes: (Recording & { bytes: number })[] };
  return { ...about, notes: notes.map(({ bytes: size, ...note }) => ({ ...note, audio: bytes.subarray(at, at += size) })) };
}

export function nearest<T extends { midi: number }>(notes: readonly T[], midi: number): T {
  return notes.reduce((best, note) => (Math.abs(note.midi - midi) < Math.abs(best.midi - midi) ? note : best));
}
/** Velocidade de leitura que leva a gravação até a nota pedida. */
export const rateFor = (recording: Pick<Recording, "midi" | "cents">, midi: number): number => 2 ** ((midi - recording.midi - recording.cents / 100) / 12);

const ONSET_WINDOW = 0.002;
const ATTACK_SECONDS = 0.6;
const FADE = { min: 0.001, max: 0.025 };
/**
 * Onde o som começa de verdade. O MP3 põe silêncio na frente, e arco, coro e sanfona demoram a encher:
 * se a nota esperasse por isso, chegaria atrasada no loop.
 */
export function findOnset(channels: Channels, rate: number): { start: number; fade: number } {
  const size = Math.max(1, Math.round(rate * ONSET_WINDOW));
  const levels: number[] = [];
  for (let at = 0; at + size <= Math.min(channels[0]!.length, rate * ATTACK_SECONDS); at += size) {
    let sum = 0;
    for (const x of channels) for (let i = at; i < at + size; i++) sum += x[i]! ** 2;
    levels.push(Math.sqrt(sum));
  }
  const top = Math.max(...levels);
  if (!(top > 0)) return { start: 0, fade: 0 };
  const first = levels.findIndex((level) => level >= top * 0.01) * size;
  const loud = levels.findIndex((level) => level >= top * 0.25) * size;
  const fade = Math.round(Math.min(Math.max((loud - first) / 4, rate * FADE.min), rate * FADE.max));
  return { start: Math.max(0, loud - fade), fade };
}

/** Trecho em que o fim da repetição se mistura com o começo. */
export const LOOP_FADE = 0.15;
/** Abaixo disto o rabo da gravação é silêncio, e só gastaria memória. */
const SILENCE = 0.0004;

export interface Prepared { channels: Channels; loop: { start: number; end: number } | null }

/** Tira o silêncio do começo e deixa a repetição pronta, com a emenda já misturada. */
export function prepareRecording(source: Channels, rate: number, { loop, slope }: Pick<Recording, "loop" | "slope">): Prepared {
  const { start, fade } = findOnset(source, rate);
  const same = source.length > 1 && source[1]!.every((x, i) => Math.abs(x - source[0]![i]!) < 1e-4);
  const cut = (same ? source.slice(0, 1) : source).map((x) => x.slice(start));
  const from = loop && Math.round(loop[0] * rate), to = loop && Math.round(loop[1] * rate);
  const channels = from && to && to < cut[0]!.length ? seam(cut, rate, from, to, slope) : trimTail(cut, rate);
  for (const x of channels) for (let i = 0; i < fade; i++) x[i]! *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fade);
  return { channels, loop: from && to && to < cut[0]!.length ? { start: from, end: to } : null };
}

function seam(source: Channels, rate: number, from: number, to: number, slope: number): Channels {
  // Som que decai: o trecho fica plano, e quem toca continua a queda no volume.
  const flat = (x: Float32Array, i: number) => x[i]! * Math.exp((slope * (i - from)) / rate);
  const size = Math.min(from, Math.round(LOOP_FADE * rate));
  let both = 0, one = 0, two = 0;
  for (const x of source) for (let i = -size; i < 0; i++) {
    const a = flat(x, to + i), b = flat(x, from + i);
    both += a * b; one += a * a; two += b * b;
  }
  const likeness = Math.max(-0.5, both / Math.sqrt(one * two + 1e-20));
  return source.map((x) => {
    const out = x.slice(0, to + 1);
    for (let i = from; i < to; i++) out[i] = flat(x, i);
    for (let i = -size; i < 0; i++) {
      const enter = (i + size) / size, leave = 1 - enter;
      // Quanto menos as pontas se parecem, mais o meio da mistura afundaria.
      const even = 1 / Math.sqrt(leave ** 2 + enter ** 2 + 2 * likeness * leave * enter);
      out[to + i] = (flat(x, to + i) * leave + flat(x, from + i) * enter) * even;
    }
    out[to] = x[from]!;
    return out;
  });
}

function trimTail(source: Channels, rate: number): Channels {
  let last = source[0]!.length;
  while (last > 0 && source.every((x) => Math.abs(x[last - 1]!) < SILENCE)) last--;
  const fade = Math.min(last, Math.round(rate * 0.03));
  return source.map((x) => {
    const out = x.slice(0, last);
    for (let i = 1; i <= fade; i++) out[last - i]! *= (i - 1) / fade;
    return out;
  });
}
