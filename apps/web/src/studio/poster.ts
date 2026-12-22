import type { VoiceLine } from "@songdev/core";

/** Uma melodia de exemplo: a nota que se quis cantar, o que saiu da boca, e onde. */
const SUNG = [
  [64, 63.88, 0, 1], [67, 67.18, 1, 1], [69, 68.05, 2, 1.5], [67, 66.8, 3.5, 0.5], [64, 63.3, 4, 1], [62, 62.1, 5, 1], [60, 58.75, 6, 1.8],
  [64, 64.22, 8, 1], [67, 66.85, 9, 1], [69, 69.3, 10, 1], [72, 71.15, 11, 1], [71, 70.6, 12, 1], [69, 68.7, 13, 2.6],
] as const;
export const POSTER_BEATS = 15.4;
export const posterAt = (midi: number): number => ((74.5 - midi) / 18) * 100;
export const POSTER_NOTES = SUNG.map(([midi, , from, beats]) => ({ midi, from, beats: beats * 0.93 }));

/** A voz escorrega até a nota, balança um pouco e cai no fim. */
export const POSTER_VOICE: VoiceLine = SUNG.map(([, sung, from, beats], k) => {
  const steps = Math.max(9, Math.round(beats * 16));
  return Array.from({ length: steps + 1 }, (_, i): [number, number] => {
    const t = i / steps;
    return [from + t * beats * 0.9, sung - 0.75 * Math.max(0, 1 - i / 3) + Math.sin(i * 0.95 + k * 1.7) * 0.13 * Math.min(1, t * 2) - (t > 0.9 ? (t - 0.9) * 3 : 0)];
  });
});

/** Uma voz sem nota nenhuma: quase reta. */
export const FLAT_VOICE = `M${Array.from({ length: 121 }, (_, i) => `${(i / 0.12).toFixed(1)} ${(520 + Math.sin(i * 0.9) * 10 * Math.abs(Math.sin(i * 0.11)) + Math.sin(i * 0.23) * 6).toFixed(1)}`).join("L")}`;
