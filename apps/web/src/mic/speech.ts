import type { TurnRequest } from "@songdev/core";
import type { Recording } from "@songdev/listen";
import { encodePcm16, toBase64 } from "../audio/wav.ts";

const SPEECH_RATE = 16_000;

/** 16 kHz mono basta para a fala e deixa o envio pequeno. */
async function toSpeechRate({ samples, sampleRate }: Recording): Promise<Float32Array> {
  if (sampleRate === SPEECH_RATE || samples.length === 0) return samples;
  const ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil((samples.length / sampleRate) * SPEECH_RATE)), SPEECH_RATE);
  const buffer = ctx.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(new Float32Array(samples), 0);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start();
  return (await ctx.startRendering()).getChannelData(0);
}

export async function speechAudio(recording: Recording): Promise<NonNullable<TurnRequest["audio"]>> {
  return { mimeType: "audio/wav", base64: toBase64(encodePcm16([await toSpeechRate(recording)], SPEECH_RATE)) };
}

/** Volume médio, para perceber quando nada foi dito. */
export function rms(samples: Float32Array): number {
  let sum = 0;
  for (const x of samples) sum += x * x;
  return samples.length > 0 ? Math.sqrt(sum / samples.length) : 0;
}
