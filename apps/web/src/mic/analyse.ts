import type { Capture, Key } from "@songdev/core";
import { detectHits, detectNotes, hitsToLoop, notesToLoop, type DetectedHit, type DetectedNote, type DrumProfile, type Recording } from "@songdev/listen";

export type SingMode = "melodia" | "batida";

/** O que o detector mediu, antes de encaixar no loop. Mudar o encaixe não exige medir de novo. */
export interface Heard { mode: SingMode; notes: DetectedNote[]; hits: DetectedHit[] }

export interface Fit {
  bpm: number;
  loopBeats: number;
  /** Batida do loop na primeira amostra. Pode ser negativa: a gravação começa um pouco antes do tempo 0. */
  startBeat: number;
  strength: number;
  key: Key | null;
  fromFirst: boolean;
}

const GRID = 0.25;

export function listen(recording: Recording, mode: SingMode, profile?: DrumProfile): Heard {
  return mode === "melodia"
    ? { mode, notes: detectNotes(recording), hits: [] }
    : { mode, notes: [], hits: detectHits(recording, profile) };
}

/** Quem canta por mais de uma volta repete a ideia; vale a primeira volta completa. */
export function firstPass<T extends { startSec: number }>(events: readonly T[], bpm: number, loopBeats: number): T[] {
  if (events.length === 0) return [];
  const first = Math.min(...events.map((e) => e.startSec));
  const limit = first + ((loopBeats - GRID / 2) * 60) / bpm;
  return events.filter((e) => e.startSec < limit);
}

export function fitToLoop(heard: Heard, fit: Fit): Capture {
  const options = {
    bpm: fit.bpm, loopBeats: fit.loopBeats, startBeat: ((fit.startBeat % fit.loopBeats) + fit.loopBeats) % fit.loopBeats,
    anchor: fit.fromFirst ? "first-event" as const : "loop" as const, grid: GRID, strength: fit.strength, ...(fit.key ? { key: fit.key } : {}),
  };
  return {
    notes: notesToLoop(firstPass(heard.notes, fit.bpm, fit.loopBeats), options),
    hits: hitsToLoop(firstPass(heard.hits, fit.bpm, fit.loopBeats), options),
  };
}
