import type { Capture, InstrumentId } from "@songdev/core";
import type { Recording } from "@songdev/listen";
import { create } from "zustand";
import type { Edits, Fit, Fitted, Heard } from "../mic/analyse.ts";
import type { Ask } from "./studio.ts";

/** "analysing" é o canto virando notas, e "sending", a fala a caminho. "measuring" é a medida do atraso, em Ajustes: também ocupa o microfone e a música. */
export type MicStep = "idle" | "opening-speech" | "opening-song" | "talking" | "counting" | "singing" | "analysing" | "sending" | "measuring";

/** Um canto gravado e já medido, à espera de um nome. */
export interface SungTake extends Fitted {
  recording: Recording; heard: Heard; fit: Fit; edits: Edits;
  /** Instrumento em que o canto vai entrar na música, e com que ele soa enquanto isso. */
  playAs: InstrumentId;
  /** O que o botão Ouvir toca. */
  listenTo: "notas" | "voz";
  /** Último pedido registrado antes deste canto. Na conferência só aparecem as respostas que vieram depois. */
  after: number;
}

interface VoiceState {
  step: MicStep;
  /** A fala ficou ligada sem segurar o botão. */
  locked: boolean;
  take: SungTake | null;
  /** Nota do canto escolhida para corrigir. */
  picked: number | null;
  /** Pedido que ficou esperando o canto ("quero um teclado assim"). */
  request: Ask | null;
}
export const useVoice = create<VoiceState>(() => ({ step: "idle", locked: false, take: null, picked: null, request: null }));

let turn = 0;
/** Começar, trocar ou cancelar passa a vez. O que ainda vinha da vez anterior confere com `isTurn` e desiste. */
export const nextTurn = (): number => ++turn;
export const isTurn = (mine: number): boolean => mine === turn;

export const isEmptyCapture = (c: Capture): boolean => c.notes.length + c.hits.length === 0;
export const isRecording = (step: MicStep): boolean => step === "talking" || step === "counting" || step === "singing";
