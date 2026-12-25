import { currentEngine, studioEngine } from "./audio.ts";

/** Onde a barra está enquanto a pessoa arrasta. A música só pula para lá quando ela solta. */
let held: number | null = null;
export const holdPlayhead = (beat: number | null): void => { held = beat; };

/** Onde a barra aparece: na mão da pessoa, no que está soando ou no ponto de onde o Tocar vai começar. */
export function playheadBeat(): number {
  const engine = currentEngine();
  return held ?? engine?.position()?.beat ?? engine?.restingBeat ?? 0;
}
/** Leva a barra para outro ponto. Tocando, a música continua dali; parada, é dali que o Tocar começa. */
export function movePlayhead(beat: number): void {
  held = null;
  void studioEngine().seek(beat);
}
