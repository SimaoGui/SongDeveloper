import { beatsToSeconds, loopBeats, type Song } from "@songdev/core";
import { MASTER_LATENCY } from "./effects.ts";
import { Mixer, type SampleSource } from "./mixer.ts";
import { loopContent, Timeline } from "./timeline.ts";

export interface RenderOptions {
  sampleRate?: number;
  /** Prepara os sons gravados para este contexto, se estiverem ligados. */
  samples?: ((ctx: BaseAudioContext) => Promise<SampleSource>) | null;
}

/** Tempo que uma nota longa e o reverb levam para sumir. */
const TAIL_SECONDS = 6;

/** Toca o loop mais rápido que o tempo real, com a mesma mesa e os mesmos instrumentos. */
export async function renderLoop(song: Song, options: RenderOptions = {}): Promise<AudioBuffer> {
  const { sampleRate = 48_000 } = options;
  const loopSeconds = beatsToSeconds(loopBeats(song), song.bpm);
  // Voltas tocadas antes da gravação: as caudas delas entram no começo, e o arquivo repete sem emenda.
  const warm = Math.ceil(TAIL_SECONDS / loopSeconds);
  const total = (warm + 1) * loopSeconds + MASTER_LATENCY;
  const ctx = new OfflineAudioContext(2, Math.ceil(total * sampleRate), sampleRate);
  const mixer = new Mixer(ctx, ctx.destination);
  if (options.samples) mixer.samples = await options.samples(ctx);
  mixer.sync(song);
  const timeline = new Timeline({ time: 0, beat: 0, bpm: song.bpm }, loopContent(song));
  for (const event of timeline.advance((warm + 1) * loopSeconds - 1e-6).events) mixer.play(event);
  const rendered = await ctx.startRendering();

  const from = Math.round((warm * loopSeconds + MASTER_LATENCY) * sampleRate);
  const length = Math.round(loopSeconds * sampleRate);
  const out = new AudioBuffer({ length, sampleRate, numberOfChannels: 2 });
  for (let c = 0; c < 2; c++) out.copyToChannel(rendered.getChannelData(c).subarray(from, from + length), c);
  return out;
}
