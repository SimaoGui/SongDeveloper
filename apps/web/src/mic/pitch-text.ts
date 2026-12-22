import { hzToMidi, midiToPitch, noteLabel } from "@songdev/core";

export interface PitchReading { pitch: string; hz: number; midi: number; cents: number; tuning: "afinado" | "grave" | "agudo" }

/** Até um quarto de semitom de diferença, o ouvido aceita como afinado. */
const IN_TUNE_CENTS = 25;

export function readPitch(hz: number): PitchReading {
  const midi = hzToMidi(hz);
  const nearest = Math.round(midi);
  const cents = Math.round((midi - nearest) * 100);
  const pitch = midiToPitch(nearest);
  return {
    pitch, hz, midi, cents,
    tuning: Math.abs(cents) <= IN_TUNE_CENTS ? "afinado" : cents < 0 ? "grave" : "agudo",
  };
}

/** "F#4" -> ["Fá", "♯", "4"], para escrever o nome grande e o resto pequeno ao lado. */
export function noteParts(pitch: string): [name: string, sharp: string, octave: string] {
  const [, name = pitch, sharp = "", octave = ""] = /^(\p{L}+)(♯?)(-?\d+)$/u.exec(noteLabel(pitch)) ?? [];
  return [name, sharp, octave];
}
export const TUNING_TEXT: Record<PitchReading["tuning"], string> = { afinado: "afinado", grave: "um pouco grave", agudo: "um pouco agudo" };
// Um formatador só: toLocaleString cria um a cada chamada, e a tela escreve o Hz a cada quadro.
const HZ = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const formatHz = (hz: number): string => HZ.format(hz);
