import { guessKey, LOOP_BARS, pitchToMidi, midiToPitch, secondsToBeats, type Capture, type Key } from "@songdev/core";
import { detectHits, detectNotes, hitsToLoop, notesToLoop, readingToLoop, understandMelody, type DetectedHit, type DetectedNote, type DrumProfile, type Reading, type Recording } from "@songdev/listen";

export type SingMode = "melodia" | "batida";
/** Quanto o app mexe no que foi cantado: só arredonda, leva para o tom ou procura a melodia que a pessoa quis cantar. */
export const HELPS = ["cantei", "leve", "inteligente"] as const;
export type Help = (typeof HELPS)[number];

/** O que o detector mediu e as melodias que ele entendeu, antes de encaixar no loop. Mudar o encaixe não exige medir de novo. */
export interface Heard { mode: SingMode; notes: DetectedNote[]; hits: DetectedHit[]; readings: Reading[] }

/** Onde a gravação cai na música. */
export interface Placing {
  bpm: number;
  loopBeats: number;
  /** Batida do loop na primeira amostra. Pode ser negativa: a gravação começa um pouco antes do tempo 0. */
  startBeat: number;
  /** A gravação começou na contagem: quem entrou adiantado conta como tempo 0, e não como fim da volta. */
  fromStart: boolean;
}
export interface Fit extends Placing {
  strength: number;
  help: Help;
  /** Qual das leituras vale, com a ajuda inteligente. */
  version: number;
  /** Tom da música ou, na primeira parte, o que o canto sugere. */
  key: Key | null;
  fromFirst: boolean;
}

/** Correções feitas à mão. A chave é o número da nota em `Heard`; o valor é a altura certa, ou null para nota apagada. */
export type Edits = ReadonlyMap<number, string | null>;
/** O que a tela conta sobre uma nota do canto. */
export interface NoteMark {
  /** Número da nota em `Heard`. */
  source: number;
  /** A nota mais próxima do que saiu da boca. */
  sung: string;
  changed: boolean;
  doubtful: boolean;
  /** Notas para trocar, começando pela que o app escolheu. */
  options: string[];
}
/** O canto encaixado no loop. `marks` acompanha as notas de `capture`. */
export interface Fitted { capture: Capture; marks: readonly NoteMark[] }

const GRID = 0.25;
/** Abaixo desta chance a nota aparece como dúvida. Nas gravações de teste, metade delas estava mesmo errada. */
const DOUBT = 0.6;
const MAX_OPTIONS = 3;

/** Pesado: roda no Worker, para a música não falhar. Veja listener.ts. */
export function listen(recording: Recording, mode: SingMode, placing: Placing, key: Key | null, profile?: DrumProfile): Heard {
  if (mode === "batida") return { mode, notes: [], hits: detectHits(recording, profile), readings: [] };
  const notes = detectNotes(recording);
  return { mode, notes, hits: [], readings: understandMelody(notes, { ...placing, ...(key ? { key } : {}) }) };
}

const sungBeat = (event: { startSec: number }, { bpm, startBeat, fromStart }: Placing): number => {
  const beat = startBeat + secondsToBeats(event.startSec, bpm);
  return fromStart ? Math.max(0, beat) : beat;
};

/** Quem canta por mais de uma volta repete a ideia; vale a primeira volta completa. */
export function firstPass<T>(events: readonly T[], beatOf: (event: T) => number, loopBeats: number): T[] {
  const entry = Math.min(...events.map(beatOf));
  return events.filter((event) => beatOf(event) < entry + loopBeats - GRID / 2);
}

const readingOf = (heard: Heard, { help, version }: Fit): Reading | undefined => (help === "inteligente" ? heard.readings[version] ?? heard.readings[0] : undefined);

/** Quanto do canto ficou de fora por não caber no loop, e o tamanho de loop em que tudo caberia (null se nem o maior serve). */
export function pastLoop(heard: Heard, fit: Fit): { lost: number; bars: (typeof LOOP_BARS)[number] | null } | null {
  const { loopBeats, fromFirst } = fit;
  const beats = readingOf(heard, fit)?.map((note) => note.step * GRID) ?? [...heard.notes, ...heard.hits].map((event) => sungBeat(event, fit));
  const lost = beats.length - firstPass(beats, (beat) => beat, loopBeats).length;
  if (lost === 0) return null;
  const entry = Math.min(...beats), span = Math.max(...beats) - entry + GRID / 2;
  const at = fromFirst ? 0 : ((entry % loopBeats) + loopBeats) % loopBeats;
  const fits = (needed: number) => LOOP_BARS.find((bars) => bars * 4 > needed) ?? null;
  return { lost, bars: fits(at + span) ?? fits(span) };
}

export function fitToLoop(heard: Heard, fit: Fit, edits: Edits = new Map()): Fitted {
  const { loopBeats, strength, fromFirst } = fit;
  const options = {
    bpm: fit.bpm, loopBeats, startBeat: fit.startBeat, ...(fit.fromStart ? { fromStart: true } : {}),
    anchor: fromFirst ? "first-event" as const : "loop" as const, grid: GRID, strength, ...(fit.key && fit.help === "leve" ? { key: fit.key } : {}),
  };
  const ofEvent = (event: { startSec: number }) => sungBeat(event, fit);
  const reading = readingOf(heard, fit);
  // O encaixe só copia o Hz. No lugar dele vai o número da nota, para saber de onde cada uma veio.
  const numbered = heard.notes.map((note, i) => ({ ...note, hz: i + 1 }));
  const notes = reading
    ? readingToLoop(firstPass(reading, (note) => note.step * GRID, loopBeats), numbered, { loopBeats, strength, fromFirst })
    : notesToLoop(firstPass(numbered, ofEvent, loopBeats), options);
  const fitted = notes.map((note) => ({ note, source: note.sungHz! - 1 })).filter(({ source }) => edits.get(source) !== null);
  return {
    capture: {
      notes: fitted.map(({ note, source }) => ({ ...note, pitch: edits.get(source) ?? note.pitch, sungHz: heard.notes[source]!.hz })),
      hits: hitsToLoop(firstPass(heard.hits, ofEvent, loopBeats), options),
    },
    marks: fitted.map(({ note, source }) => mark(heard, note.pitch, source, edits.get(source) ?? null, reading)),
  };
}

function mark(heard: Heard, chosen: string, source: number, edited: string | null, reading: Reading | undefined): NoteMark {
  const sung = midiToPitch(Math.round(heard.notes[source]!.midi));
  const read = (reading ?? heard.readings[0])?.find((note) => note.source === source);
  const likely = read ? [read.midi, ...read.others].map(midiToPitch) : [];
  return {
    source, sung, changed: pitchToMidi(edited ?? chosen) !== pitchToMidi(sung),
    doubtful: reading !== undefined && edited === null && (read?.sure ?? 1) < DOUBT,
    options: [...new Set([chosen, sung, ...likely])].slice(0, MAX_OPTIONS),
  };
}

/** Tom que o próprio canto sugere, ou null se há poucas notas diferentes para dizer. */
export const suggestKey = (heard: Heard, placing: Placing): Key | null =>
  guessKey(fitToLoop(heard, { ...placing, strength: 1, help: "inteligente", version: 0, key: null, fromFirst: false }).capture.notes);
