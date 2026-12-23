/** Perto de uma batida, a barra gruda nela: quem quer começar no tempo não precisa de mira. */
const MAGNET_PX = 6, MAGNET_BEATS = 0.25;
/** O fim do loop é o começo da volta seguinte, então a barra para um pouco antes. */
const END_GAP = 0.25;

export const keepInLoop = (beat: number, beats: number): number => Math.min(beats - END_GAP, Math.max(0, beat));

/** A batida que fica em um ponto da régua. */
export function beatUnder(x: number, { left, width }: { left: number; width: number }, beats: number): number {
  const beat = ((x - left) / width) * beats, line = Math.round(beat);
  return keepInLoop(Math.abs(beat - line) <= Math.min(MAGNET_BEATS, (MAGNET_PX * beats) / width) ? line : beat, beats);
}

/** Posição como o músico conta: compasso e tempo, com o quarto de tempo mais próximo. */
export function beatText(beat: number): string {
  const quarters = Math.round(beat * 4);
  return `compasso ${Math.floor(quarters / 16) + 1}, tempo ${String((quarters % 16) / 4 + 1).replace(".", ",")}`;
}
