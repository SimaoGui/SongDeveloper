import { hzToMidi, midiToPitch, noteLabel, type Key } from "@songdev/core";
import { nearest } from "./live.ts";

/** `pitch` é a nota que a pessoa parece querer; `midi`, a altura que saiu. */
export interface PitchReading { pitch: string; midi: number; phrase: string }

/** Até um quarto de semitom de diferença, o ouvido aceita como afinado. */
const IN_TUNE = 0.25;

export function readPitch(hz: number, key: Key | null = null): PitchReading {
  const midi = hzToMidi(hz), sung = Math.round(midi), meant = nearest(midi, key), off = meant - midi;
  const phrase = meant !== sung ? `Saiu ${noteName(midiToPitch(sung))}, entendi ${noteName(midiToPitch(meant))}`
    : Math.abs(off) <= IN_TUNE ? "Afinada" : off > 0 ? "Um pouco grave, tudo bem" : "Um pouco aguda, tudo bem";
  return { pitch: midiToPitch(meant), midi, phrase };
}

/** "F#4" -> "Fá♯". */
export const noteName = (pitch: string): string => noteLabel(pitch).replace(/-?\d+$/, "");
/** "F#4" -> ["Fá♯", "4"], para escrever o nome grande e a oitava pequena ao lado. */
export const noteParts = (pitch: string): [name: string, octave: string] => [noteName(pitch), /-?\d+$/.exec(pitch)?.[0] ?? ""];
// Um formatador só: toLocaleString cria um a cada chamada, e a tela escreve o Hz o tempo todo.
const HZ = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const formatHz = (hz: number): string => HZ.format(hz);
