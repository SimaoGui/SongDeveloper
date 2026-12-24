import { beatsToSeconds, loopBeats, songBars, BEATS_PER_BAR, type Song } from "@songdev/core";
import { MASTER_LATENCY } from "./effects.ts";
import { Mixer } from "./mixer.ts";
import { prepareSounds } from "./prepare.ts";
import { keepRecorded } from "./recordings.ts";
import { loopContent, Timeline } from "./timeline.ts";
import { needsOf } from "./voices.ts";

/** Tempo que uma nota longa e o reverb levam para sumir. */
const TAIL_SECONDS = 6;
/** O resto das caudas é silêncio. O arquivo da música inteira acaba onde o som acaba. */
const SILENCE = 1e-4;
/** As notas entram na mesa aos poucos: com todas de uma vez, uma música comprida levaria minutos. */
const STEP_SECONDS = 4;

/**
 * Toca a música mais rápido que o tempo real, com a mesma mesa e os mesmos instrumentos.
 * Um loop sai pronto para repetir sem emenda; com seções, a música toca do começo ao fim e deixa a última nota sumir.
 */
export async function renderSong(song: Song, sampleRate = 48_000): Promise<AudioBuffer> {
  // Aqui dá para esperar: o arquivo sai com as gravações, e não com o som que as substitui.
  const needs = needsOf(song.parts, song, sampleRate);
  keepRecorded("wav", needs);
  try {
    await prepareSounds(needs);
    return await (song.sections ? renderWhole : renderLoop)(song, sampleRate);
  } finally { keepRecorded("wav", []); }
}

async function renderLoop(song: Song, sampleRate: number): Promise<AudioBuffer> {
  const loopSeconds = beatsToSeconds(loopBeats(song), song.bpm);
  // Voltas tocadas antes da gravação: as caudas delas entram no começo, e o arquivo repete sem emenda.
  const warm = Math.ceil(TAIL_SECONDS / loopSeconds);
  const rendered = await play(song, (warm + 1) * loopSeconds, 0, sampleRate);
  const from = Math.round((warm * loopSeconds + MASTER_LATENCY) * sampleRate);
  return cut(rendered, from, Math.round(loopSeconds * sampleRate));
}

async function renderWhole(song: Song, sampleRate: number): Promise<AudioBuffer> {
  const seconds = beatsToSeconds(songBars(song) * BEATS_PER_BAR, song.bpm);
  const rendered = await play(song, seconds, TAIL_SECONDS, sampleRate);
  const from = Math.round(MASTER_LATENCY * sampleRate), end = Math.round(seconds * sampleRate);
  let last = rendered.length - 1;
  const [left, right] = [rendered.getChannelData(0), rendered.getChannelData(1)];
  while (last > from + end && Math.abs(left[last]!) < SILENCE && Math.abs(right[last]!) < SILENCE) last--;
  return cut(rendered, from, Math.min(rendered.length - from, Math.max(end, last + 1 - from)));
}

/** Toca `seconds` da música desde o começo e grava mais `tail`. */
async function play(song: Song, seconds: number, tail: number, sampleRate: number): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil((seconds + tail + MASTER_LATENCY) * sampleRate), sampleRate);
  const mixer = new Mixer(ctx, ctx.destination);
  mixer.sync(song);
  const timeline = new Timeline({ time: 0, beat: 0, bpm: song.bpm }, loopContent(song));
  const last = seconds - 1e-6, steps: Promise<void>[] = [];
  const schedule = (until: number) => { for (const event of timeline.advance(Math.min(until, last)).events) mixer.play(event); };
  // O Firefox não sabe parar no meio: nele, tudo entra antes.
  if (typeof ctx.suspend !== "function") schedule(last);
  else {
    // As notas de cada trecho entram um trecho antes.
    schedule(2 * STEP_SECONDS);
    for (let at = STEP_SECONDS; at < seconds; at += STEP_SECONDS) {
      steps.push(ctx.suspend(at).then(() => {
        try { schedule(at + 2 * STEP_SECONDS); } finally { void ctx.resume(); }
      }));
    }
  }
  const [rendered] = await Promise.all([ctx.startRendering(), ...steps]);
  return rendered;
}

function cut(from: AudioBuffer, start: number, length: number): AudioBuffer {
  const out = new AudioBuffer({ length, sampleRate: from.sampleRate, numberOfChannels: 2 });
  for (let c = 0; c < 2; c++) out.copyToChannel(from.getChannelData(c).subarray(start, start + length), c);
  return out;
}
