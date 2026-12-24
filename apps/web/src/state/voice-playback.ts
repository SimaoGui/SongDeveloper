import { beatsToSeconds } from "@songdev/core";
import type { Engine } from "../audio/engine.ts";
import { useStudio } from "./studio.ts";
import type { Fit, Heard } from "../mic/analyse.ts";
import type { SungTake } from "./voice-state.ts";

const LOUD = 0.8;
let playing: { source: AudioBufferSourceNode; gain: GainNode } | null = null;

/** Toca a gravação da pessoa junto com a música, no lugar em que ela foi cantada. */
export async function playVoice(engine: Engine, { recording, heard, fit }: SungTake): Promise<void> {
  stopVoice();
  const { ctx } = engine;
  const source = ctx.createBufferSource(), gain = ctx.createGain();
  const mine = playing = { source, gain };
  await engine.play({ from: 0, rehearse: true });
  const zero = engine.timeOf(0);
  if (playing !== mine || zero === null) return;
  const { samples, sampleRate } = heard.clean ?? recording;
  const buffer = ctx.createBuffer(1, Math.max(1, samples.length), sampleRate);
  buffer.getChannelData(0).set(samples);
  source.buffer = buffer;
  gain.gain.value = LOUD / Math.max(0.05, samples.reduce((peak, x) => Math.max(peak, Math.abs(x)), 0));
  source.connect(gain).connect(ctx.destination);
  const { from, at, seconds } = sungPart(heard, fit, buffer.duration);
  source.start(zero + Math.max(0, at), from + Math.max(0, -at), seconds);
  source.onended = () => { if (playing === mine) { stopVoice(); engine.pause(); } };
}

/**
 * O trecho cantado da gravação e em que segundo da música ele toca. Sem fala é a gravação toda, no lugar em que ela foi cantada.
 * Com fala, o canto vai para onde as notas dele estão, sem esperar as voltas em que a pessoa falava.
 */
export function sungPart({ talk, notes }: Pick<Heard, "talk" | "notes">, { startBeat, bpm, loopBeats, fromFirst }: Fit, total: number): { from: number; at: number; seconds: number } {
  const start = beatsToSeconds(startBeat, bpm), first = notes[0];
  if (!talk?.sung || !first) return { from: 0, at: start, seconds: total };
  const [from, to] = talk.sung, loop = beatsToSeconds(loopBeats, bpm), lead = first.startSec - from;
  const entry = fromFirst ? 0 : (((start + first.startSec) % loop) + loop) % loop;
  return { from, at: entry - lead, seconds: to - from };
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
