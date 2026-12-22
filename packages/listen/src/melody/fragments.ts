import { clamp } from "../dsp.ts";
import type { DetectedNote } from "../types.ts";

/** Sons mais próximos que isto estão colados: sem pausa nem consoante no meio. */
const JOINED_SEC = 0.025;
/** Pesos de uma regressão logística, medidos em 450 gravações de pessoas cantarolando melodias conhecidas. A ordem é a de `clues`. */
const WEIGHTS = [
  -0.921, -2.248, 1.028, 5.705, 1.654, -4.104, -0.161, -1.377, -0.082, 0.089, 0.047, -0.341, -0.164, -0.331, -2.236, 1.198, 0.448, -0.999, 0.429, -0.609, 3.021,
];

function clues(notes: readonly DetectedNote[], i: number): number[] {
  const note = notes[i]!, before = notes[i - 1], after = notes[i + 1];
  const gapBefore = before ? note.startSec - before.startSec - before.durationSec : 1;
  const gapAfter = after ? after.startSec - note.startSec - note.durationSec : 1;
  const joinedBefore = gapBefore < JOINED_SEC ? 1 : 0, joinedAfter = gapAfter < JOINED_SEC ? 1 : 0;
  const jumpBefore = before ? Math.abs(before.midi - note.midi) : 6, jumpAfter = after ? Math.abs(after.midi - note.midi) : 6;
  const ratio = (other: DetectedNote | undefined) => (other ? clamp(Math.log(note.durationSec / other.durationSec), -2, 2) : 0);
  const loudness = (n: DetectedNote | undefined) => (n ? Math.log(n.level + 0.02) : -9);
  const size = clamp(Math.log(note.durationSec / 0.15), -1, 2);
  const passing = before && after && (note.midi - before.midi) * (after.midi - note.midi) > 0 ? 1 : 0;
  return [
    1, size, joinedBefore, joinedAfter,
    joinedBefore * Math.exp(-jumpBefore), joinedAfter * Math.exp(-jumpAfter), joinedBefore * Math.min(jumpBefore, 3), joinedAfter * Math.min(jumpAfter, 3),
    ratio(before), ratio(after), joinedBefore * ratio(before), joinedAfter * ratio(after),
    passing * (joinedBefore + joinedAfter), clamp(loudness(note) - Math.max(loudness(before), loudness(after)), -2, 1), note.confidence,
    before ? 0 : 1, after ? 0 : 1, joinedBefore * joinedAfter * size, size * size, clamp(gapBefore, 0, 0.5), clamp(gapAfter, 0, 0.5),
  ];
}

/** Chance de cada nota ouvida ser só um pedaço da vizinha: o deslize até ela, o ataque ou o resto do som. */
export const fragmentChances = (notes: readonly DetectedNote[]): number[] => notes.map((_, i) => {
  const score = clues(notes, i).reduce((sum, clue, k) => sum + clue * WEIGHTS[k]!, 0);
  return clamp(1 / (1 + Math.exp(-score)), 1e-4, 0.98);
});
