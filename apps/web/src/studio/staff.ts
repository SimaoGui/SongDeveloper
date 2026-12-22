import { isInKey, midiToPitch, noteLabel, TONICS, type DrumId, type Key, type VoiceLine } from "@songdev/core";
import { DRUM_LABELS, DRUM_ORDER } from "../ui/instruments.ts";

/** Uma linha da pauta, com o nome ao lado. `at` vai de 0 a 100, de cima para baixo. */
export interface StaffRow { id: string; label: string; at: number; tonic: boolean; midi: number | null }
export interface Range { low: number; high: number }
export interface Staff { range: Range; rows: readonly StaffRow[]; /** Altura de um semitom, em %. */ row: number; at: (midi: number) => number }

/** Alturas que precisam caber, com folga, em pelo menos `least` semitons. */
export function rangeOf(midis: readonly number[], margin: number, least: number): Range {
  let low = Math.floor(Math.min(...midis)) - margin, high = Math.ceil(Math.max(...midis)) + margin;
  if (midis.length === 0) { low = 57; high = 62; }
  while (high - low + 1 < least) { high++; if (high - low + 1 < least) low--; }
  return { low, high };
}
/** As notas com folga e a linha da voz inteira, que pode passar um pouco delas. */
export function rangeWith(notes: readonly number[], voice: readonly number[]): Range {
  const { low, high } = voice.length === 0 ? rangeOf(notes, 2, 0) : wider(rangeOf(notes, 2, 0), rangeOf(voice, 1, 0));
  return rangeOf([low, high], 0, 18);
}
/** Quanto da duração cada nota ocupa no desenho: o que falta separa uma da outra. */
export const APART = 0.95;
export const wider = (a: Range, b: Range): Range => ({ low: Math.min(a.low, b.low), high: Math.max(a.high, b.high) });

const NATURALS: Key = { tonic: "C", mode: "major" };
/** Com mais semitons que isto, só as notas do acorde do tom têm nome: as vizinhas ficariam uma em cima da outra. */
const ROOMY = 21;

/** Uma pauta feita para o tom: só as notas dele ganham linha e nome. */
export function pitchStaff(range: Range, key: Key | null): Staff {
  const { low, high } = range, size = high - low + 1, at = (midi: number) => ((high + 0.5 - midi) / size) * 100;
  const scale = key ?? NATURALS, rows: StaffRow[] = [];
  for (let midi = high; midi >= low; midi--) {
    if (!isInKey(midi, scale)) continue;
    const step = (midi - TONICS.indexOf(scale.tonic) + 120) % 12;
    if (size > ROOMY && ![0, 7, scale.mode === "minor" ? 3 : 4].includes(step)) continue;
    rows.push({ id: String(midi), label: noteLabel(midiToPitch(midi)), at: at(midi), tonic: key !== null && step === 0, midi });
  }
  return { range, rows, row: 100 / size, at };
}

const USUAL: readonly DrumId[] = ["kick", "snare", "hihat_closed"];
/** Uma linha por som da boca. As três de sempre aparecem mesmo vazias. */
export function drumStaff(used: readonly DrumId[]): { rows: readonly StaffRow[]; at: (drum: DrumId) => number } {
  const drums = DRUM_ORDER.filter((drum) => USUAL.includes(drum) || used.includes(drum));
  const at = (drum: DrumId) => ((drums.indexOf(drum) + 0.5) / drums.length) * 100;
  return { rows: drums.map((drum) => ({ id: drum, label: DRUM_LABELS[drum], at: at(drum), tonic: false, midi: null })), at };
}

/** A linha da voz para um desenho de 1000 × 1000. */
export const voicePath = (voice: VoiceLine, beats: number, at: (midi: number) => number): string =>
  voice.map((piece) => piece.map(([beat, midi], i) => `${i ? "L" : "M"}${((beat / beats) * 1000).toFixed(1)} ${(at(midi) * 10).toFixed(1)}`).join("")).join("");

export const across = (beat: number, beats: number): string => `${(beat / beats) * 100}%`;
