import { MAX_EVENTS_PER_PART, midiToPitch, quantizeBeat, secondsToBeats, snapToKey } from "@songdev/core";
import type { Hit, Key, Note } from "@songdev/core";
import { clamp } from "./dsp.ts";
import type { AlignOptions, DetectedHit, DetectedNote } from "./types.ts";

/** Velocidade do som mais fraco: cantar baixo não pode sumir na mixagem. */
export const MIN_VELOCITY = 0.4;
/** Sobra menor que isto depois de um corte não se ouve como nota. */
const MIN_NOTE_BEATS = 0.05;
/** Inícios mais próximos que isto são o mesmo instante. */
const SAME_START_BEATS = 0.01;

/** Desafinação constante: mínimo de notas, e quanto elas precisam concordar (0 = espalhadas, 1 = idênticas). */
const TUNING_MIN_NOTES = 3;
const TUNING_MIN_AGREEMENT = 0.7;
/** Com poucas notas a concordância pode ser sorte; este mínimo (notas × concordância²) exige mais dela. */
const TUNING_MIN_EVIDENCE = 2;
/** Desvio menor que este, em semitons, já arredonda certo e não se mexe. */
const TUNING_MIN_OFFSET = 0.1;
/** Perto de meio semitom não dá para saber se a pessoa cantou acima ou abaixo; o tom da música decide. */
const TUNING_AMBIGUOUS_OFFSET = 0.35;

const tidy = (beat: number): number => Math.round(beat * 1e6) / 1e6;
const velocityOf = (level: number): number =>
  tidy(MIN_VELOCITY + (1 - MIN_VELOCITY) * Math.sqrt(clamp(Number.isFinite(level) ? level : 0, 0, 1)));

interface Placed<T> { event: T; startBeat: number; slot: number }

function checkOptions({ bpm, loopBeats, startBeat }: AlignOptions): void {
  if (!(bpm > 0 && Number.isFinite(bpm))) throw new Error("BPM inválido para alinhar a gravação.");
  if (!(loopBeats > 0 && Number.isFinite(loopBeats))) throw new Error("Tamanho de loop inválido para alinhar a gravação.");
  if (!Number.isFinite(startBeat)) throw new Error("Posição inicial inválida para alinhar a gravação.");
}

/** Põe cada som no loop. slot identifica a posição da grade mais próxima, já dentro do loop. */
function place<T extends { startSec: number }>(events: T[], options: AlignOptions): Placed<T>[] {
  checkOptions(options);
  const { bpm, loopBeats, startBeat, anchor, grid, strength } = options;
  const valid = events.filter((e) => Number.isFinite(e.startSec)).sort((a, b) => a.startSec - b.startSec);
  const firstSec = valid[0]?.startSec ?? 0;
  const placed: Placed<T>[] = [];
  for (const event of valid) {
    const beat = anchor === "first-event" ? secondsToBeats(event.startSec - firstSec, bpm) : startBeat + secondsToBeats(event.startSec, bpm);
    // A volta é a da grade mais próxima, não a do instante cantado: quem entra um pouco antes do fim está no tempo 0 da próxima.
    const target = grid > 0 ? quantizeBeat(beat, grid) : beat;
    const lap = Math.floor(target / loopBeats + 1e-9);
    // Sem posição no loop para dobrar, o que passa do fim fica de fora.
    if (anchor === "first-event" && lap > 0) continue;
    const start = Math.max(0, tidy(quantizeBeat(beat, grid, strength) - lap * loopBeats));
    if (start >= loopBeats) continue;
    const slot = grid > 0 ? Math.round((target - lap * loopBeats) / grid) : start;
    placed.push({ event, startBeat: start, slot });
  }
  return placed.sort((a, b) => a.startBeat - b.startBeat);
}

function quantizeDuration(beats: number, { grid, strength }: AlignOptions): number {
  if (!(grid > 0)) return beats;
  const target = Math.max(grid, quantizeBeat(beats, grid));
  return beats + (target - beats) * clamp(strength, 0, 1);
}

const toNearestNote = (midi: number, key: Key | undefined): number => (key ? snapToKey(midi, key) : Math.round(midi));

/**
 * Quanto a pessoa cantou acima (+) ou abaixo (-) da afinação padrão, em semitons, quando o desvio é o mesmo em todas as notas.
 * Quem canta sem referência costuma errar por igual; arredondar nota por nota espalharia a melodia. Devolve 0 se elas não concordam.
 */
export function tuningOffset(notes: Pick<DetectedNote, "midi" | "durationSec">[], key?: Key): number {
  if (notes.length < TUNING_MIN_NOTES) return 0;
  let x = 0, y = 0, total = 0, squares = 0;
  for (const { midi, durationSec } of notes) {
    // A parte fracionária é circular: +0,49 e -0,49 são quase a mesma desafinação.
    x += durationSec * Math.cos(2 * Math.PI * midi);
    y += durationSec * Math.sin(2 * Math.PI * midi);
    total += durationSec;
    squares += durationSec ** 2;
  }
  const agreement = Math.hypot(x, y) / total;
  const effectiveNotes = total ** 2 / squares;
  const offset = Math.atan2(y, x) / (2 * Math.PI);
  if (agreement < TUNING_MIN_AGREEMENT || effectiveNotes * agreement ** 2 < TUNING_MIN_EVIDENCE || Math.abs(offset) < TUNING_MIN_OFFSET) return 0;
  if (!key || Math.abs(offset) < TUNING_AMBIGUOUS_OFFSET) return offset;
  const other = offset - Math.sign(offset);
  const strain = (shift: number): number =>
    notes.reduce((sum, { midi, durationSec }) => sum + durationSec * Math.abs(snapToKey(midi - shift, key) - (midi - shift)), 0);
  return strain(other) < strain(offset) ? other : offset;
}

export function notesToLoop(notes: DetectedNote[], options: AlignOptions): Note[] {
  const valid = notes.filter((n) => Number.isFinite(n.midi) && n.durationSec > 0 && Number.isFinite(n.durationSec));
  const placed = place(valid, options);
  const offset = tuningOffset(valid, options.key);
  const result: Note[] = [];
  for (const { event, startBeat } of placed) {
    const beats = Math.min(quantizeDuration(secondsToBeats(event.durationSec, options.bpm), options), options.loopBeats - startBeat);
    if (!(beats > 0)) continue;
    const midi = toNearestNote(event.midi - offset, options.key);
    const note: Note = { pitch: midiToPitch(clamp(midi, 0, 127)), startBeat, beats: tidy(beats), velocity: velocityOf(event.level) };
    if (event.hz > 0 && Number.isFinite(event.hz)) note.sungHz = event.hz;
    addMonophonic(result, note);
  }
  return result.slice(0, MAX_EVENTS_PER_PART);
}

/** A voz é uma só: a nota nova corta a anterior, e no mesmo instante fica a mais longa. */
function addMonophonic(notes: Note[], note: Note): void {
  const previous = notes.at(-1);
  if (!previous) { notes.push(note); return; }
  const gap = note.startBeat - previous.startBeat;
  if (gap < SAME_START_BEATS) {
    if (note.beats > previous.beats) notes[notes.length - 1] = { ...note, startBeat: previous.startBeat };
    return;
  }
  if (previous.beats > gap) previous.beats = tidy(gap);
  if (previous.beats < MIN_NOTE_BEATS) notes.pop();
  notes.push(note);
}

export function hitsToLoop(hits: DetectedHit[], options: AlignOptions): Hit[] {
  const bySlot = new Map<string, Hit>();
  for (const { event, startBeat, slot } of place(hits, options)) {
    const hit: Hit = { drum: event.drum, startBeat, velocity: velocityOf(event.level) };
    const id = `${hit.drum}@${slot}`;
    const existing = bySlot.get(id);
    if (!existing || hit.velocity > existing.velocity) bySlot.set(id, hit);
  }
  return [...bySlot.values()].sort((a, b) => a.startBeat - b.startBeat).slice(0, MAX_EVENTS_PER_PART);
}

