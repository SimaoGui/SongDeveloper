import type { MicStep, SungTake } from "./voice-state.ts";
import { isEmptyCapture } from "./voice-state.ts";

/** O que ocupa o palco. É sempre uma coisa só. */
export type View = "comeco" | "faixas" | "contagem" | "canto" | "conferir" | "nada";

export function viewOf(step: MicStep, take: SungTake | null, hasParts: boolean): View {
  if (step === "singing") return "canto";
  if (step === "opening-song" || step === "counting" || (step === "analysing" && !take)) return "contagem";
  if (take) return isEmptyCapture(take.capture) ? "nada" : "conferir";
  return hasParts ? "faixas" : "comeco";
}
/** Enquanto ouve o canto, a tela inteira é da voz. */
export const isListening = (view: View): boolean => view === "contagem" || view === "canto";
