import type { TurnRequest } from "@songdev/core";
import type { Recording, Span } from "@songdev/listen";
import { encodePcm16, toBase64 } from "../audio/wav.ts";

type Speech = NonNullable<TurnRequest["audio"]>;

const SPEECH_RATE = 16_000;
const PAUSE_SECONDS = 0.3;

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

export async function speechAudio(recording: Recording): Promise<Speech> {
  return { mimeType: "audio/wav", base64: toBase64(encodePcm16([await toSpeechRate(recording)], SPEECH_RATE)) };
}

const HEADER_BYTES = 44;
const pcmOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).subarray(HEADER_BYTES);
/** Junta duas falas feitas por `speechAudio`, com um respiro entre elas. */
export function joinSpeech(...speeches: Speech[]): Speech {
  const pause = new Uint8Array(SPEECH_RATE * 2 * PAUSE_SECONDS), all = speeches.flatMap(({ base64 }, i) => (i > 0 ? [pause, pcmOf(base64)] : [pcmOf(base64)]));
  const bytes = new Uint8Array(all.reduce((sum, piece) => sum + piece.length, 0));
  let at = 0;
  for (const piece of all) { bytes.set(piece, at); at += piece.length; }
  const samples = Float32Array.from(new Int16Array(bytes.buffer), (v) => v / 32768);
  return { mimeType: "audio/wav", base64: toBase64(encodePcm16([samples], SPEECH_RATE)) };
}

/** Só os trechos falados de uma gravação, na ordem. */
export async function spokenAudio({ samples, sampleRate }: Recording, spans: readonly Span[]): Promise<Speech> {
  const pieces = await Promise.all(spans.map(([from, to]) => speechAudio({ samples: samples.slice(Math.round(from * sampleRate), Math.round(to * sampleRate)), sampleRate })));
  return pieces.length === 1 ? pieces[0]! : joinSpeech(...pieces);
}

/** Volume médio, para perceber quando nada foi dito. */
export function rms(samples: Float32Array): number {
  let sum = 0;
  for (const x of samples) sum += x * x;
  return samples.length > 0 ? Math.sqrt(sum / samples.length) : 0;
}
