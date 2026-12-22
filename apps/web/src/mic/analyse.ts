import { guessKey, LOOP_BARS, secondsToBeats, type Capture, type Key } from "@songdev/core";
import { detectHits, detectNotes, hitsToLoop, notesToLoop, type DetectedHit, type DetectedNote, type DrumProfile, type Recording } from "@songdev/listen";

export type SingMode = "melodia" | "batida";

/** O que o detector mediu, antes de encaixar no loop. Mudar o encaixe não exige medir de novo. */
export interface Heard { mode: SingMode; notes: DetectedNote[]; hits: DetectedHit[] }

export interface Fit {
  bpm: number;
  loopBeats: number;
  /** Batida do loop na primeira amostra. Pode ser negativa: a gravação começa um pouco antes do tempo 0. */
  startBeat: number;
  /** A gravação começou na contagem: quem entrou adiantado conta como tempo 0, e não como fim da volta. */
  fromStart: boolean;
  strength: number;
  key: Key | null;
  fromFirst: boolean;
}

/** Correções feitas à mão. A chave é o número da nota em `Heard`; o valor é a altura certa, ou null para nota apagada. */
export type Edits = ReadonlyMap<number, string | null>;
/** O canto encaixado no loop. `sources` diz de qual nota ouvida veio cada nota de `capture`. */
export interface Fitted { capture: Capture; sources: readonly number[] }

const GRID = 0.25;

/** Pesado: roda no Worker, para a música não falhar. Veja listener.ts. */
export function listen(recording: Recording, mode: SingMode, profile?: DrumProfile): Heard {
  return mode === "melodia"
    ? { mode, notes: detectNotes(recording), hits: [] }
    : { mode, notes: [], hits: detectHits(recording, profile) };
}

type Placing = Pick<Fit, "bpm" | "loopBeats" | "startBeat" | "fromStart">;

/** Onde o canto entra, em segundos. Adiantado na contagem, entra no tempo 0. */
function entrySec(events: readonly { startSec: number }[], { bpm, startBeat, fromStart }: Placing): number {
  const first = Math.min(...events.map((e) => e.startSec));
  return fromStart ? Math.max(first, (-startBeat * 60) / bpm) : first;
}

/** Quem canta por mais de uma volta repete a ideia; vale a primeira volta completa. */
export function firstPass<T extends { startSec: number }>(events: readonly T[], placing: Placing): T[] {
  if (events.length === 0) return [];
  const limit = entrySec(events, placing) + ((placing.loopBeats - GRID / 2) * 60) / placing.bpm;
  return events.filter((e) => e.startSec < limit);
}

/** Quanto do canto ficou de fora por não caber no loop, e o tamanho de loop em que tudo caberia (null se nem o maior serve). */
export function pastLoop(heard: Heard, fit: Fit): { lost: number; bars: (typeof LOOP_BARS)[number] | null } | null {
  const { bpm, loopBeats, startBeat, fromFirst } = fit;
  const events = [...heard.notes, ...heard.hits];
  if (events.length === 0) return null;
  const lost = events.length - firstPass(events, fit).length;
  if (lost === 0) return null;
  const first = entrySec(events, fit);
  const span = secondsToBeats(Math.max(...events.map((e) => e.startSec)) - first, bpm) + GRID / 2;
  const entry = startBeat + secondsToBeats(first, bpm);
  const at = fromFirst ? 0 : ((entry % loopBeats) + loopBeats) % loopBeats;
  const fits = (beats: number) => LOOP_BARS.find((bars) => bars * 4 > beats) ?? null;
  return { lost, bars: fits(at + span) ?? fits(span) };
}

export function fitToLoop(heard: Heard, fit: Fit, edits: Edits = new Map()): Fitted {
  const options = {
    bpm: fit.bpm, loopBeats: fit.loopBeats, startBeat: fit.startBeat, ...(fit.fromStart ? { fromStart: true } : {}),
    anchor: fit.fromFirst ? "first-event" as const : "loop" as const, grid: GRID, strength: fit.strength, ...(fit.key ? { key: fit.key } : {}),
  };
  // O encaixe só copia o Hz. No lugar dele vai o número da nota, para saber de onde cada uma veio.
  const numbered = heard.notes.map((note, i) => ({ ...note, hz: i + 1 }));
  const fitted = notesToLoop(firstPass(numbered, fit), options)
    .map((note) => ({ note, source: note.sungHz! - 1 }))
    .filter(({ source }) => edits.get(source) !== null);
  return {
    sources: fitted.map(({ source }) => source),
    capture: {
      notes: fitted.map(({ note, source }) => ({ ...note, pitch: edits.get(source) ?? note.pitch, sungHz: heard.notes[source]!.hz })),
      hits: hitsToLoop(firstPass(heard.hits, fit), options),
    },
  };
}

const TRUST_NOTES = 8;
const PRECISE = 0.7;

/** De 0 a 1: quanto as notas concordam na distância até o semitom. Quem canta desafinado por igual também é preciso. */
function precision(notes: readonly DetectedNote[]): number {
  const sum = (wave: (turn: number) => number) => notes.reduce((total, n) => total + wave(2 * Math.PI * n.midi), 0);
  return Math.hypot(sum(Math.cos), sum(Math.sin)) / Math.max(1, notes.length);
}

/**
 * Tom que o próprio canto sugere, ou null se há poucas notas diferentes para dizer.
 * `trusted` diz se vale ajustar sem perguntar. Com poucas notas o palpite erra demais, e quem canta
 * preciso não precisa dele: um tom errado estragaria notas certas.
 */
export function suggestKey(heard: Heard, fit: Fit): { key: Key | null; trusted: boolean } {
  const { notes } = fitToLoop(heard, { ...fit, key: null }).capture;
  return { key: guessKey(notes), trusted: notes.length >= TRUST_NOTES && precision(heard.notes) < PRECISE };
}
