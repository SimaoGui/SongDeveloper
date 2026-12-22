import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { beatsToSeconds, midiToHz, pitchToMidi, type DrumId } from "@songdev/core";
import { encodeWav, type Recording } from "@songdev/listen";
import { REAL_SAMPLES, SYNTHETIC_MARKER, SYNTHETIC_SAMPLES, isMain, runCli } from "./env.ts";
import { samplesOf } from "./recordings.ts";
import type { BeatSample, MelodySample } from "./score.ts";

/**
 * "Gravações" de mentira, só para testar o caminho inteiro sem microfone.
 * Uma voz de verdade é bem mais difícil: acerto aqui não diz nada sobre a qualidade do detector.
 */

const SAMPLE_RATE = 48_000;
const TAIL_SEC = 0.6;
/** A página de gravação começa o arquivo no tempo 0; sobra só o atraso de quem canta. */
const LATE_SEC = { min: 0.05, max: 0.15 } as const;

/** Gerador pseudoaleatório com semente: o mesmo id sempre dá o mesmo áudio. */
function random(seed: string): () => number {
  let state = [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const between = (rnd: () => number, lo: number, hi: number): number => lo + (hi - lo) * rnd();

function silence(seconds: number, rnd: () => number): Float32Array {
  const out = new Float32Array(Math.ceil(seconds * SAMPLE_RATE));
  for (let i = 0; i < out.length; i++) out[i] = between(rnd, -0.0015, 0.0015);
  return out;
}

/** Vogal com harmônicos, vibrato leve, ataque suave e a consoante "t" antes de cada nota. */
function sing(out: Float32Array, atSec: number, seconds: number, midi: number, rnd: () => number): void {
  const hz = midiToHz(midi);
  const start = Math.round(atSec * SAMPLE_RATE);
  const length = Math.round(seconds * SAMPLE_RATE);
  const consonant = Math.round(0.02 * SAMPLE_RATE);
  for (let i = 0; i < consonant; i++) {
    const at = start - consonant + i;
    if (at >= 0 && at < out.length) out[at]! += between(rnd, -0.05, 0.05);
  }
  let phase = 0;
  for (let i = 0; i < length && start + i < out.length; i++) {
    const t = i / SAMPLE_RATE;
    const vibrato = 0.15 * Math.sin(2 * Math.PI * 5.2 * t) * Math.min(1, t / 0.4);
    phase += (2 * Math.PI * hz * 2 ** (vibrato / 12)) / SAMPLE_RATE;
    let value = 0;
    for (let h = 1; h <= 8; h++) {
      // Dois formantes largos, parecidos com um "a".
      const f = h * hz;
      value += (0.25 + Math.exp(-(((f - 750) / 350) ** 2)) + 0.6 * Math.exp(-(((f - 1200) / 400) ** 2))) / h * Math.sin(h * phase);
    }
    const envelope = Math.min(1, t / 0.03) * Math.min(1, (seconds - t) / 0.05);
    out[start + i]! += 0.18 * value * envelope;
  }
}

/** Ruído filtrado de forma simples: agudo tira os graves, médio fica no meio. */
function noise(rnd: () => number, highPass: boolean): () => number {
  let last = 0;
  let low = 0;
  return () => {
    const white = between(rnd, -1, 1);
    const high = white - last;
    last = white;
    low += 0.35 * (white - low);
    return highPass ? high * 0.6 : low;
  };
}

function mouth(out: Float32Array, atSec: number, drum: DrumId, rnd: () => number): void {
  const start = Math.round(atSec * SAMPLE_RATE);
  const gain = between(rnd, 0.75, 1);
  const tune = between(rnd, 0.92, 1.08);
  const hiss = noise(rnd, drum === "hihat_closed" || drum === "hihat_open");
  const seconds = { kick: 0.13, snare: 0.12, hihat_closed: 0.05, hihat_open: 0.24 }[drum as "kick"] ?? 0.1;
  let phase = 0;
  for (let i = 0; i < seconds * SAMPLE_RATE && start + i < out.length; i++) {
    const t = i / SAMPLE_RATE;
    const attack = Math.min(1, t / 0.002);
    const decay = Math.exp((-4.5 * t) / seconds);
    let value: number;
    if (drum === "kick") {
      phase += (2 * Math.PI * tune * (60 + 90 * Math.exp(-t / 0.03))) / SAMPLE_RATE;
      value = Math.sin(phase) + 0.15 * hiss() * Math.exp(-t / 0.01);
    } else if (drum === "snare") {
      phase += (2 * Math.PI * tune * 220) / SAMPLE_RATE;
      value = 0.35 * Math.sin(phase) + 0.9 * hiss();
    } else {
      value = 0.5 * hiss();
    }
    out[start + i]! += 0.6 * gain * attack * decay * value;
  }
}

/** transpose imita uma pessoa que canta em outra região. */
export function synthMelody(sample: MelodySample, transpose: number): Recording {
  const rnd = random(sample.id);
  const startsAt = between(rnd, LATE_SEC.min, LATE_SEC.max);
  const last = sample.notes.at(-1)!;
  const out = silence(startsAt + beatsToSeconds(last.startBeat + last.beats, sample.bpm) + TAIL_SEC, rnd);
  for (const n of sample.notes) {
    const at = startsAt + beatsToSeconds(n.startBeat, sample.bpm) + between(rnd, -0.03, 0.03);
    sing(out, at, beatsToSeconds(n.beats, sample.bpm) * 0.88, pitchToMidi(n.pitch)! + transpose + between(rnd, -0.2, 0.2), rnd);
  }
  return { samples: out, sampleRate: SAMPLE_RATE };
}

export function synthHits(id: string, hits: { drum: DrumId; atSec: number }[]): Recording {
  const rnd = random(id);
  const startsAt = between(rnd, LATE_SEC.min, LATE_SEC.max);
  const out = silence(startsAt + hits.at(-1)!.atSec + TAIL_SEC, rnd);
  for (const h of hits) mouth(out, startsAt + h.atSec + between(rnd, -0.015, 0.015), h.drum, rnd);
  return { samples: out, sampleRate: SAMPLE_RATE };
}
export const synthBeat = (sample: BeatSample): Recording =>
  synthHits(sample.id, sample.hits.map((h) => ({ drum: h.drum, atSec: beatsToSeconds(h.startBeat, sample.bpm) })));

/** Grava calibração, melodias e batidas. Recusa uma pasta com gravações que não foram feitas aqui. */
export function writeSynthetic(dir: string): number {
  const ours = existsSync(join(dir, SYNTHETIC_MARKER));
  const hasWavs = existsSync(dir) && readdirSync(dir).some((f) => f.endsWith(".wav"));
  if (resolve(dir) === REAL_SAMPLES || (hasWavs && !ours)) throw new Error(`${dir} é uma pasta de gravações de verdade. Escolha outra.`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, SYNTHETIC_MARKER), "Áudio gerado por tools/phase0/src/synth.ts. Não são gravações de verdade.\n");
  let files = 0;
  const save = (id: string, recording: Recording) => { writeFileSync(join(dir, `${id}.wav`), encodeWav(recording)); files++; };
  for (const c of samplesOf("calibracao")) save(c.id, synthHits(c.id, Array.from({ length: c.repetitions }, (_, i) => ({ drum: c.drum, atSec: i * 0.8 }))));
  // Metade das melodias sai uma oitava abaixo, para passar pela transposição do avaliador.
  samplesOf("melodia").forEach((m, i) => save(m.id, synthMelody(m, i % 2 ? -12 : 0)));
  for (const b of samplesOf("batida")) save(b.id, synthBeat(b));
  return files;
}

async function main(): Promise<number> {
  const { positionals } = parseArgs({ allowPositionals: true });
  const dir = resolve(positionals[0] ?? SYNTHETIC_SAMPLES);
  const files = writeSynthetic(dir);
  console.log(`${files} arquivos sintéticos em ${dir}`);
  console.log("Agora rode: npx tsx tools/phase0/src/evaluate.ts --sintetico" + (positionals[0] ? ` --samples ${positionals[0]}` : ""));
  return 0;
}

if (isMain(import.meta.url)) await runCli(main);
