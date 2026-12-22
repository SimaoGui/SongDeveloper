import { MASTER_LATENCY } from "../audio/effects.ts";
import { Metronome } from "../audio/metronome.ts";
import { clickDelay } from "../mic/clicks.ts";
import { audioContext, openMicrophone, restMicrophone, studioEngine } from "./audio.ts";
import { pause, play, useStudio } from "./studio.ts";
import { useVoice } from "./voice-state.ts";

const CLICKS = [0.4, 1, 1.6, 2.2];

/** Toca quatro cliques, ouve pelo microfone e devolve o ajuste em ms, já descontado o que o navegador informa. */
export async function measureLatency(): Promise<number | null> {
  const wasPlaying = useStudio.getState().playing;
  useVoice.setState({ step: "measuring" });
  pause();
  try { return await listenToClicks(); }
  finally {
    useVoice.setState({ step: "idle" });
    if (wasPlaying) await play();
  }
}

async function listenToClicks(): Promise<number | null> {
  const ctx = audioContext();
  const mic = await openMicrophone();
  const take = mic.record();
  const metronome = new Metronome(ctx, ctx.destination);
  const start = ctx.currentTime + 0.1;
  for (const time of CLICKS) metronome.click({ time: start + time, accent: true });
  const { samples, sampleRate } = await take.finish(start, start + CLICKS.at(-1)! + 0.6);
  restMicrophone();
  metronome.disconnect();
  // O metrônomo soma o atraso da mesa ao horário pedido, e outputDelay também o inclui.
  const delay = clickDelay(samples, sampleRate, CLICKS.map((t) => t + MASTER_LATENCY));
  if (delay === null) return null;
  return Math.round((delay + MASTER_LATENCY - studioEngine().outputDelay - mic.inputLatency) * 1000);
}
