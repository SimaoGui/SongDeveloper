import { emptySong, pitchToMidi } from "@songdev/core";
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

/** Toca uma nota avulsa com o som da parte. */
export const hearNote = (partId: string, pitch: string): Promise<void> => studioEngine().audition(partId, pitchToMidi(pitch)!);

let microphone: Microphone | null = null;
let opening: Promise<Microphone> | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
/** O microfone fica aberto entre uma fala e outra, para não perder a primeira sílaba, e fecha depois de um tempo parado. */
const IDLE_MS = 90_000;

const lostListeners: (() => void)[] = [];
/** O microfone foi desconectado, ou a permissão retirada, com a página usando. */
export const whenMicrophoneIsLost = (listener: () => void): void => { lostListeners.push(listener); };

export function openMicrophone(): Promise<Microphone> {
  clearTimeout(idle);
  if (microphone?.live) return Promise.resolve(microphone);
  if (opening) return opening;
  closeMicrophone();
  const mine = open().finally(() => { if (opening === mine) opening = null; });
  opening = mine;
  return mine;

  async function open(): Promise<Microphone> {
    const ctx = audioContext();
    await ctx.resume();
    const mic = await Microphone.open(ctx);
    // Fechado enquanto abria (a pessoa trocou de tela): não pode ficar ligado.
    if (opening !== mine) { mic.close(); return mic; }
    mic.onLost = () => { closeMicrophone(); for (const listener of lostListeners) listener(); };
    return (microphone = mic);
  }
}
/** Na tela de toque, um clique que começou ainda não libera o som; o fim dele libera. */
export function wakeAudio(): void { if (context?.state === "suspended") void context.resume(); }
export function restMicrophone(): void {
  clearTimeout(idle);
  idle = setTimeout(closeMicrophone, IDLE_MS);
}
export function closeMicrophone(): void {
  clearTimeout(idle);
  opening = null;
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
