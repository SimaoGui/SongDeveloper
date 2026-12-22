import { snapToKey, type DrumId, type Key, type VoiceLine } from "@songdev/core";
import type { TracePoint } from "./trace.ts";

/** Uma nota que acabou de sair da boca, do jeito que dá para saber na hora. Quando a pessoa termina, o detector ouve tudo de novo. */
export interface LiveNote { from: number; to: number; midi: number }
export interface LiveHit { beat: number; pass: number; drum: DrumId }

/** Pausa mais curta que isto, em medidas, é falha do detector e não o fim da nota. */
const GAP = 2;
/** Só vira outra nota quem fica nela por este tanto de medidas: passar por uma altura não conta. */
const SETTLED = 4;
const SHORTEST = 3;

/** Nota que a pessoa parece querer: com o tom conhecido, a mais próxima dentro dele. */
export const nearest = (midi: number, key: Key | null): number => (key ? snapToKey(midi, key) : Math.round(midi));

export function liveNotes(points: readonly TracePoint[], key: Key | null): LiveNote[] {
  const notes: LiveNote[] = [];
  let note: (LiveNote & { count: number }) | null = null, silent = 0, moving: TracePoint[] = [];
  const close = () => { if (note && note.count >= SHORTEST) notes.push({ from: note.from, to: note.to, midi: note.midi }); note = null; moving = []; };
  const open = (from: TracePoint, to: TracePoint, midi: number, count: number) => { note = { from: from.beat, to: to.beat, midi, count }; moving = []; };
  for (const point of points) {
    if (point.midi === null) { if (++silent >= GAP) close(); continue; }
    silent = 0;
    const midi = nearest(point.midi, key);
    if (!note) { open(point, point, midi, 1); continue; }
    const current: LiveNote & { count: number } = note;
    if (midi === current.midi) { current.to = point.beat; current.count++; moving = []; continue; }
    if (moving.length > 0 && nearest(moving[0]!.midi!, key) !== midi) moving = [];
    moving.push(point);
    if (moving.length < SETTLED) continue;
    const first = moving[0]!, count = moving.length;
    // Um deslize no começo é o caminho até a nota, e não uma nota antes dela.
    if (current.count < SHORTEST) open({ ...first, beat: current.from }, point, midi, count);
    else { close(); open(first, point, midi, count); }
  }
  close();
  return notes;
}

/** Um salto maior que isto, em semitons entre duas medidas, é erro do detector ou outra nota: a linha quebra. */
const JUMP = 2.5;
export function liveVoice(points: readonly TracePoint[]): VoiceLine {
  const line: VoiceLine = [];
  let piece: VoiceLine[number] = [], last: number | null = null;
  for (const { beat, midi } of points) {
    if (midi === null || (last !== null && Math.abs(midi - last) > JUMP)) { if (piece.length > 1) line.push(piece); piece = []; }
    if (midi !== null) piece.push([beat, midi]);
    last = midi;
  }
  if (piece.length > 1) line.push(piece);
  return line;
}

const LOUD_ENOUGH = 0.16;
/** Quanto o volume precisa subir sobre o mais baixo recente para ser uma batida nova. */
const RISE = 0.14;
const REST_BEATS = 0.12;
const QUIET = 0.1;

/** Batidas com a boca, na hora em que acontecem. "ts" cruza o zero muito mais que "tum", e "pá" fica no meio. */
export class LiveBeat {
  hits: LiveHit[] = [];
  /** O silêncio antes da primeira medida: quem bate bem no tempo 1 também conta. */
  #floor = QUIET;
  clear(): void { this.hits = []; this.#floor = QUIET; }
  hear(beat: number, pass: number, level: number, samples: Float32Array, sampleRate: number): void {
    const last = this.hits.at(-1);
    const rested = !last || last.pass !== pass || beat - last.beat > REST_BEATS;
    if (rested && level > LOUD_ENOUGH && level - this.#floor > RISE) {
      this.hits.push({ beat, pass, drum: drumOf(samples, sampleRate) });
      this.#floor = level;
    } else this.#floor = Math.min(this.#floor + 0.004, level);
  }
}

function drumOf(samples: Float32Array, sampleRate: number): DrumId {
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) if ((samples[i - 1]! < 0) !== (samples[i]! < 0)) crossings++;
  const hz = (crossings / 2 / samples.length) * sampleRate;
  return hz > 3000 ? "hihat_closed" : hz > 700 ? "snare" : "kick";
}
export const liveBeat = new LiveBeat();
