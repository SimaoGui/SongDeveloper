import { beatsToSeconds } from "@songdev/core";
import type { Engine } from "../audio/engine.ts";
import { useStudio } from "./studio.ts";
import type { SungTake } from "./voice-state.ts";

const LOUD = 0.8;
let playing: { source: AudioBufferSourceNode; gain: GainNode } | null = null;

/** Toca a gravação da pessoa junto com a música, no lugar em que ela foi cantada. */
export async function playVoice(engine: Engine, { recording, heard, fit }: SungTake): Promise<void> {
  stopVoice();
  const { ctx } = engine;
  const source = ctx.createBufferSource(), gain = ctx.createGain();
  const mine = playing = { source, gain };
  await engine.play({ from: 0 });
  const zero = engine.timeOf(0);
  if (playing !== mine || zero === null) return;
  const { samples, sampleRate } = heard.clean ?? recording;
  const buffer = ctx.createBuffer(1, Math.max(1, samples.length), sampleRate);
  buffer.getChannelData(0).set(samples);
  source.buffer = buffer;
  gain.gain.value = LOUD / Math.max(0.05, samples.reduce((peak, x) => Math.max(peak, Math.abs(x)), 0));
  source.connect(gain).connect(ctx.destination);
  const start = beatsToSeconds(fit.startBeat, fit.bpm);
  source.start(zero + Math.max(0, start), Math.max(0, -start));
  source.onended = () => { if (playing === mine) { stopVoice(); engine.pause(); } };
}

export function stopVoice(): void {
  const last = playing;
  playing = null;
  if (!last) return;
  if (last.source.buffer) { last.source.onended = null; last.source.stop(); }
  last.gain.disconnect();
}
// Quem parar a música, de qualquer lugar, para também a voz.
useStudio.subscribe(({ playing: music }, before) => { if (before.playing && !music) stopVoice(); });
