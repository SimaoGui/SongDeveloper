import { emptySong } from "@songdev/core";
import { Engine } from "../audio/engine.ts";
import { Microphone } from "../mic/microphone.ts";
import { useSettings } from "./settings.ts";

/** Um AudioContext para tudo. Só nasce no primeiro clique, porque antes disso o navegador bloqueia o som. */
let context: AudioContext | null = null;
export function audioContext(): AudioContext {
  context ??= new AudioContext({ latencyHint: "interactive" });
  return context;
}

let engine: Engine | null = null;
let onCreate: ((engine: Engine) => void) | null = null;
export const currentEngine = (): Engine | null => engine;
export function whenEngineStarts(listener: (engine: Engine) => void): void { onCreate = listener; }
export function studioEngine(): Engine {
  if (!engine) {
    engine = new Engine(audioContext(), emptySong());
    onCreate?.(engine);
  }
  return engine;
}

let microphone: Microphone | null = null;
let opening: Promise<Microphone> | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
/** O microfone fica aberto entre uma fala e outra, para não perder a primeira sílaba, e fecha depois de um tempo parado. */
const IDLE_MS = 90_000;

export async function openMicrophone(): Promise<Microphone> {
  clearTimeout(idle);
  if (microphone?.live) return microphone;
  opening ??= (async () => {
    const ctx = audioContext();
    await ctx.resume();
    microphone = await Microphone.open(ctx);
    return microphone;
  })().finally(() => { opening = null; });
  return opening;
}
export const microphoneReady = (): boolean => microphone?.live ?? false;
export function restMicrophone(): void {
  clearTimeout(idle);
  idle = setTimeout(closeMicrophone, IDLE_MS);
}
export function closeMicrophone(): void {
  clearTimeout(idle);
  microphone?.close();
  microphone = null;
}

/**
 * Tempo entre um som ser agendado e a voz que o acompanhou aparecer na gravação:
 * mesa e saída de áudio + entrada do microfone + ajuste da pessoa.
 */
export function voiceDelay(engine: Engine, mic: Microphone): number {
  return engine.outputDelay + mic.inputLatency + useSettings.getState().latencyMs / 1000;
}
