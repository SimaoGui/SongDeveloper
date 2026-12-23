import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { midiToHz } from "@songdev/core";
import { findOnset, nearest, type Channels } from "@songdev/web/pack";
import { loudness } from "./measure.ts";
import { REPOS, STEP, type Layer, type Source } from "./sources.ts";

export const RATE = 48_000;
const MAX_OUTPUT = 1 << 28;

/** Uma nota gravada, antes de virar timbre. */
export interface Take { midi: number; path: string; layer: Layer }

const LETTERS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
/** "A#3", "bb1" ou "061": o jeito de escrever a nota muda de coleção para coleção. */
export function readNote(text: string): number {
  const found = /^([a-g])([#b]?)(-?\d)$/i.exec(text);
  if (!found) return Number(text);
  return 12 * (Number(found[3]) + 1) + LETTERS[found[1]!.toLowerCase()]! + (found[2] === "#" ? 1 : found[2] === "b" ? -1 : 0);
}

/** As notas que uma camada tem, da mais grave à mais aguda, uma gravação para cada. */
export function takesOf(folder: string, layer: Layer, source: Pick<Source, "from" | "to">): Take[] {
  const { from = source.from, to = source.to, dir, name, up = 0, every = 1 } = layer;
  const place = join(folder, REPOS[layer.repo].folder, dir);
  const byNote = new Map<number, Take>();
  for (const file of readdirSync(place).sort()) {
    const found = name.exec(file);
    if (!found) continue;
    const midi = readNote(found[1]!) * every + up;
    // Um pouco além das pontas: uma nota vizinha ainda serve para a última da região.
    if (midi >= from - 2 && midi <= to + 2 && !byNote.has(midi)) byNote.set(midi, { midi, path: join(place, file), layer });
  }
  if (byNote.size === 0) throw new Error(`nenhuma gravação em ${place} com ${name}`);
  return [...byNote.values()].sort((a, b) => a.midi - b.midi);
}

/** Deixa cerca de uma nota a cada três semitons, sem abrir buraco onde a coleção já é mais espaçada. */
export function thin<T extends { midi: number }>(takes: readonly T[]): T[] {
  const kept: T[] = [];
  takes.forEach((take, i) => {
    const last = kept.at(-1), next = takes[i + 1];
    if (!last || !next || take.midi - last.midi >= STEP || next.midi - last.midi > STEP + 1) kept.push(take);
  });
  return kept;
}

export function decode(path: string): Channels {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", String(RATE), "-"], { maxBuffer: MAX_OUTPUT });
  return split(raw);
}
function split(raw: Buffer): Channels {
  const samples = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const [left, right] = [0, 1].map((c) => Float32Array.from({ length: samples.length / 2 }, (_, i) => samples[i * 2 + c]!)) as [Channels[0], Channels[0]];
  return left.every((x, i) => Math.abs(x - right[i]!) < 1e-4) ? [left] : [left, right];
}

export function encode(channels: Channels, quality: number): { bytes: Uint8Array<ArrayBuffer>; heard: Channels } {
  const count = channels[0]!.length;
  const samples = new Float32Array(count * channels.length);
  channels.forEach((x, c) => { for (let i = 0; i < count; i++) samples[i * channels.length + c] = x[i]!; });
  const options = { input: Buffer.from(samples.buffer), maxBuffer: MAX_OUTPUT };
  const bytes = execFileSync("ffmpeg", [
    "-v", "error", "-f", "f32le", "-ac", String(channels.length), "-ar", String(RATE), "-i", "-",
    "-c:a", "libmp3lame", "-q:a", String(quality), "-map_metadata", "-1", "-id3v2_version", "0", "-fflags", "+bitexact", "-f", "mp3", "-",
  ], options);
  const back = execFileSync("ffmpeg", ["-v", "error", "-f", "mp3", "-i", "-", "-f", "f32le", "-ac", "2", "-ar", String(RATE), "-"], { input: bytes, maxBuffer: MAX_OUTPUT });
  return { bytes: new Uint8Array(bytes), heard: split(back) };
}

/** Um microfone só, o mais próximo do som: somar os dois lados apagaria partes dele. */
const oneSide = (channels: Channels): Channels => {
  const power = channels.map((x) => x.reduce((sum, v) => sum + v * v, 0));
  return [channels[power.indexOf(Math.max(...power))]!];
};

/** Tira o ronco da sala, que fica abaixo da nota. */
export function highpass(x: Float32Array, hz: number): Channels[0] {
  const w = (2 * Math.PI * hz) / RATE, alpha = Math.sin(w) / Math.SQRT2, cos = Math.cos(w), a0 = 1 + alpha;
  const b0 = (1 + cos) / 2 / a0, b1 = -(1 + cos) / a0, a1 = (-2 * cos) / a0, a2 = (1 - alpha) / a0;
  const out = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const now = x[i]!, y = b0 * now + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = now; y2 = y1; y1 = y; out[i] = y;
  }
  return out;
}

const QUIET = 0.02;
const BEFORE = 0.03;
/** A gravação a partir do ataque, com a duração pedida e o fim apagando. */
export function openTake(take: Pick<Take, "path" | "midi">, { seconds, stereo = false, held = false }: Pick<Source, "seconds" | "stereo" | "held">): Channels {
  const whole = decode(take.path);
  const sides = (stereo ? whole : oneSide(whole)).map((x) => highpass(x, midiToHz(take.midi) * 0.55));
  const top = sides.reduce((max, x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), max), 0);
  const first = Math.min(...sides.map((x) => { const at = x.findIndex((v) => Math.abs(v) > top * QUIET); return at < 0 ? x.length : at; }));
  const cut = sides.map((x) => x.slice(Math.max(0, first - Math.round(BEFORE * RATE))));
  const { start } = findOnset(cut, RATE);
  const from = Math.max(0, start - Math.round(BEFORE * RATE));
  const kept = cut.map((x) => x.slice(from, from + Math.round(seconds * RATE)));
  const end = held ? stillBlowing(kept) : kept[0]!.length;
  return kept.map((x) => x.slice(0, end));
}

/** Até onde o músico ainda segura a nota: o que vem depois é o som morrendo na sala, e não se repete. */
function stillBlowing(channels: Channels): number {
  const size = Math.round(0.05 * RATE), count = Math.floor(channels[0]!.length / size);
  const levels = Array.from({ length: count }, (_, i) => Math.sqrt(channels.reduce((sum, x) => sum + x.subarray(i * size, (i + 1) * size).reduce((s, v) => s + v * v, 0), 0)));
  const usual = [...levels].sort((a, b) => a - b)[Math.floor(count / 2)]!;
  return (levels.findLastIndex((level) => level > usual * 0.5) + 1) * size;
}

/** Apaga o fim em curva, para uma nota longa morrer sem susto. */
export function fadeEnd(channels: Channels, seconds: number): void {
  const n = channels[0]!.length, size = Math.min(n, Math.round(seconds * RATE));
  for (const x of channels) for (let i = 0; i < size; i++) x[n - 1 - i]! *= 0.5 - 0.5 * Math.cos((Math.PI * i) / size);
}

export function scale(channels: Channels, gain: number): Channels {
  return channels.map((x) => x.map((v) => v * gain));
}

const REACH = 32;
/** Lê a gravação mais depressa ou mais devagar, com filtro de 64 pontos. */
export function resample(x: Float32Array, speed: number): Channels[0] {
  const out = new Float32Array(Math.floor((x.length - 1) / speed));
  // Lendo mais depressa, o que passaria da metade da taxa voltaria como apito.
  const open = Math.min(1, 1 / speed);
  for (let i = 0; i < out.length; i++) {
    const at = i * speed, base = Math.floor(at);
    let sum = 0;
    for (let k = Math.max(0, base - REACH + 1); k <= Math.min(x.length - 1, base + REACH); k++) {
      const gap = at - k, turn = Math.PI * gap * open;
      sum += x[k]! * (Math.abs(turn) < 1e-9 ? 1 : Math.sin(turn) / turn) * (0.5 + 0.5 * Math.cos((Math.PI * gap) / REACH));
    }
    out[i] = sum * open;
  }
  return out;
}

/** Soma as camadas que cobrem a nota, cada uma levada até ela e posta no seu lugar. */
export function mix(target: number, layers: { layer: Layer; takes: Take[] }[], source: Source, cents: (channels: Channels, midi: number) => number): Channels {
  const out: Channels = [0, 1].map(() => new Float32Array(Math.round(source.seconds * RATE)));
  for (const { layer, takes } of layers) {
    const { from = source.from, to = source.to, gain = 0, pan = 0, detune = 0, late = 0 } = layer;
    if (target < from || target > to) continue;
    const take = nearest(takes, target);
    const sound = openTake(take, { ...source, seconds: source.seconds * 1.35 });
    const speed = 2 ** ((target - take.midi + (detune - cents(sound, take.midi)) / 100) / 12);
    // Perto da ponta da região a camada vai sumindo: a passagem entre instrumentos não tem degrau.
    const inside = Math.min(target - from + 1, to - target + 1) / 5;
    const level = (10 ** (gain / 20) * Math.min(1, Math.max(0.35, inside))) / loudness(sound, RATE);
    const delay = Math.round(late * RATE);
    const angle = ((pan + 1) * Math.PI) / 4;
    const side = (c: number) => (sound.length > 1 ? Math.min(1, 1 + (c ? pan : -pan)) : Math.SQRT2 * (c ? Math.sin(angle) : Math.cos(angle)));
    out.forEach((x, c) => {
      const heard = resample(sound[Math.min(c, sound.length - 1)]!, speed);
      for (let i = 0; i + delay < x.length && i < heard.length; i++) x[i + delay]! += heard[i]! * level * side(c) * 0.1;
    });
  }
  // As camadas têm durações diferentes: o timbre vai até onde todas ainda soam.
  const last = out[0]!.findLastIndex((v) => v !== 0) + 1;
  return out.map((x) => x.slice(0, last));
}
