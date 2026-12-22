import { MAX_EVENTS_PER_PART, midiToPitch, quantizeBeat, secondsToBeats, snapToKey } from "@songdev/core";
import type { Hit, Key, Note } from "@songdev/core";
import { clamp } from "./dsp.ts";
import type { Reading } from "./melody/understand.ts";
import type { AlignOptions, DetectedHit, DetectedNote } from "./types.ts";

/** Velocidade do som mais fraco: cantar baixo não pode sumir na mixagem. */
export const MIN_VELOCITY = 0.4;
/** Sobra menor que isto depois de um corte não se ouve como nota. */
const MIN_NOTE_BEATS = 0.05;
/** Inícios mais próximos que isto são o mesmo instante. */
const SAME_START_BEATS = 0.01;

/** Na contagem, um som que acabou antes do tempo 0 ainda é a entrada da pessoa se veio até isto antes; mais cedo é respiração ou clique. */
const EARLY_ENTRY_SEC = 0.25;

const TUNING_MIN_NOTES = 3;
/** Com o tom conhecido: desvios testados, em semitons, e o custo de cada semitom de desvio, para não corrigir quem só oscila. */
const TUNING_RANGE = 0.6;
const TUNING_STEP = 0.05;
export const TUNING_PENALTY = 0.3;
/** Sem o tom: quanto as notas precisam concordar (0 = espalhadas, 1 = idênticas). */
const TUNING_MIN_AGREEMENT = 0.7;
/** Com poucas notas a concordância pode ser sorte; este mínimo (notas × concordância²) exige mais dela. */
const TUNING_MIN_EVIDENCE = 2;
/** Desvio menor que este, em semitons, já arredonda certo e não se mexe. */
const TUNING_MIN_OFFSET = 0.1;

const tidy = (beat: number): number => Math.round(beat * 1e6) / 1e6;
const velocityOf = (level: number): number =>
  tidy(MIN_VELOCITY + (1 - MIN_VELOCITY) * Math.sqrt(clamp(Number.isFinite(level) ? level : 0, 0, 1)));

/** cutBeats: quanto do começo do som ficou antes do tempo 0. */
interface Placed<T> { event: T; startBeat: number; slot: number; cutBeats: number }

function checkOptions({ bpm, loopBeats, startBeat }: AlignOptions): void {
  if (!(bpm > 0 && Number.isFinite(bpm))) throw new Error("BPM inválido para alinhar a gravação.");
  if (!(loopBeats > 0 && Number.isFinite(loopBeats))) throw new Error("Tamanho de loop inválido para alinhar a gravação.");
  if (!Number.isFinite(startBeat)) throw new Error("Posição inicial inválida para alinhar a gravação.");
}

/** Põe cada som no loop. slot identifica a posição da grade mais próxima, já dentro do loop. */
function place<T extends { startSec: number; durationSec?: number }>(events: T[], options: AlignOptions): Placed<T>[] {
  checkOptions(options);
  const { bpm, loopBeats, anchor, grid, strength } = options;
  const fromStart = anchor === "loop" && options.fromStart === true;
  // Quem já dobrou a posição para dentro do loop manda 15,7 no lugar de -0,3.
  const startBeat = fromStart && options.startBeat > loopBeats / 2 ? options.startBeat - loopBeats : options.startBeat;
  const valid = events.filter((e) => Number.isFinite(e.startSec)).sort((a, b) => a.startSec - b.startSec);
  const firstSec = valid[0]?.startSec ?? 0;
  const placed: Placed<T>[] = [];
  for (const event of valid) {
    const sung = anchor === "first-event" ? secondsToBeats(event.startSec - firstSec, bpm) : startBeat + secondsToBeats(event.startSec, bpm);
    const beat = fromStart ? Math.max(0, sung) : sung;
    const cutBeats = beat - sung;
    const isOver = cutBeats >= secondsToBeats(event.durationSec ?? 0, bpm);
    if (isOver && cutBeats > secondsToBeats(EARLY_ENTRY_SEC, bpm)) continue;
    // A volta é a da grade mais próxima, não a do instante cantado: quem entra um pouco antes do fim está no tempo 0 da próxima.
    const target = grid > 0 ? quantizeBeat(beat, grid) : beat;
    const lap = Math.floor(target / loopBeats + 1e-9);
    // Sem posição no loop para dobrar, o que passa do fim fica de fora.
    if (anchor === "first-event" && lap > 0) continue;
    const start = Math.max(0, tidy(quantizeBeat(beat, grid, strength) - lap * loopBeats));
    if (start >= loopBeats) continue;
    const slot = grid > 0 ? Math.round((target - lap * loopBeats) / grid) : start;
    placed.push({ event, startBeat: start, slot, cutBeats });
  }
  return placed.sort((a, b) => a.startBeat - b.startBeat);
}

function quantizeDuration(beats: number, { grid, strength }: AlignOptions): number {
  if (!(grid > 0)) return beats;
  const target = Math.max(grid, quantizeBeat(beats, grid));
  return beats + (target - beats) * clamp(strength, 0, 1);
}

const toNearestNote = (midi: number, key: Key | undefined): number => (key ? snapToKey(midi, key) : Math.round(midi));

type Sung = Pick<DetectedNote, "midi" | "durationSec">;

/**
 * Quanto a pessoa cantou acima (+) ou abaixo (-) da afinação padrão, em semitons, quando o desvio é o mesmo em todas as notas.
 * Quem canta sem referência costuma errar por igual; arredondar nota por nota espalharia a melodia. Devolve 0 se elas não concordam.
 */
export function tuningOffset(notes: Sung[], key?: Key): number {
  if (notes.length < TUNING_MIN_NOTES) return 0;
  return key ? offsetForKey(notes, key) : offsetWithoutKey(notes);
}

/** O desvio que deixa as notas mais perto das notas do tom. O tom resolve o que a fração sozinha não diz, como +0,5 ou -0,5. */
function offsetForKey(notes: Sung[], key: Key): number {
  const total = notes.reduce((sum, { durationSec }) => sum + durationSec, 0);
  const cost = (offset: number): number => notes.reduce((sum, { midi, durationSec }) => {
    const pitch = midi - offset;
    return sum + (durationSec / total) * Math.abs(snapToKey(pitch, key) - pitch);
  }, TUNING_PENALTY * Math.abs(offset));
  let best = 0, bestCost = cost(0);
  for (let step = 1; step * TUNING_STEP <= TUNING_RANGE + 1e-9; step++) {
    for (const offset of [step * TUNING_STEP, -step * TUNING_STEP]) {
      const candidate = cost(offset);
      if (candidate < bestCost - 1e-9) { best = offset; bestCost = candidate; }
    }
  }
  return best;
}

function offsetWithoutKey(notes: Sung[]): number {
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
  const isReliable = agreement >= TUNING_MIN_AGREEMENT && effectiveNotes * agreement ** 2 >= TUNING_MIN_EVIDENCE;
  return isReliable && Math.abs(offset) >= TUNING_MIN_OFFSET ? offset : 0;
}

/** Duração que sobra depois do tempo 0. Um som curto inteiro adiantado não some: vale pelo menos um passo da grade. */
function remainingBeats(durationSec: number, cutBeats: number, { bpm, grid }: AlignOptions): number {
  const beats = secondsToBeats(durationSec, bpm);
  return Math.max(beats - cutBeats, Math.min(beats, grid > 0 ? grid : MIN_NOTE_BEATS));
}

export function notesToLoop(notes: DetectedNote[], options: AlignOptions): Note[] {
  const valid = notes.filter((n) => Number.isFinite(n.midi) && n.durationSec > 0 && Number.isFinite(n.durationSec));
  const placed = place(valid, options);
  const offset = tuningOffset(placed.map((p) => p.event), options.key);
  const result: Note[] = [];
  for (const { event, startBeat, cutBeats } of placed) {
    const beats = Math.min(quantizeDuration(remainingBeats(event.durationSec, cutBeats, options), options), options.loopBeats - startBeat);
    if (!(beats > 0)) continue;
    const midi = toNearestNote(event.midi - offset, options.key);
    const note: Note = { pitch: midiToPitch(clamp(midi, 0, 127)), startBeat, beats: tidy(beats), velocity: velocityOf(event.level) };
    if (event.hz > 0 && Number.isFinite(event.hz)) note.sungHz = event.hz;
    addMonophonic(result, note);
  }
  return result.slice(0, MAX_EVENTS_PER_PART);
}

/** Põe uma leitura no loop. `strength` 0 mantém o quanto a pessoa se adiantou ou atrasou em relação ao próprio pulso. */
export function readingToLoop(reading: Reading, heard: readonly DetectedNote[], { loopBeats, strength, fromFirst = false }: { loopBeats: number; strength: number; fromFirst?: boolean }): Note[] {
  const first = reading[0]?.step ?? 0, loopSteps = loopBeats * 4;
  const placed = reading.map((note) => ({ ...note, slot: (((note.step - (fromFirst ? first : 0)) % loopSteps) + loopSteps) % loopSteps })).sort((a, b) => a.slot - b.slot);
  const result: Note[] = [];
  for (const { source, midi, slot, late, length } of placed) {
    const { hz, level } = heard[source]!;
    const startBeat = tidy(Math.max(0, slot + (1 - clamp(strength, 0, 1)) * late) / 4);
    const note: Note = { pitch: midiToPitch(clamp(midi, 0, 127)), startBeat, beats: tidy(Math.min(length / 4, loopBeats - startBeat)), velocity: velocityOf(level) };
    if (hz > 0 && Number.isFinite(hz)) note.sungHz = hz;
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

