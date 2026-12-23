import { midiToHz } from "@songdev/core";
import type { Recording } from "../src/index.ts";

/** Voz e bateria de boca sintéticas, com tempos e alturas conhecidos. São mais limpas que gente: servem para medir regressão, não para prometer acerto. */

export type Syllable = "a" | "da" | "la" | "ta" | "sa";
export interface SungNote { midi: number; startSec: number; durationSec: number; syllable?: Syllable; level?: number }
export interface VoiceOptions {
  sampleRate?: number;
  /** Distância entre a voz e o ruído de fundo, em dB. */
  snrDb?: number;
  vibratoSemitones?: number;
  vibratoHz?: number;
  /** Quanto a voz entra abaixo da nota, em semitons, e em quanto tempo chega nela. */
  scoopSemitones?: number;
  scoopSec?: number;
  /** Tempo de passagem entre notas ligadas. */
  glideSec?: number;
  /** Ganho extra do segundo harmônico, em dB: provoca erro de oitava. */
  secondHarmonicDb?: number;
  tailSec?: number;
  seed?: number;
}

export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fromDb = (db: number): number => 10 ** (db / 20);
/** Formantes de um "a": centro (Hz), largura (Hz) e ganho (dB). */
const FORMANTS = [[750, 110, 0], [1250, 130, -5], [2600, 180, -14], [3500, 250, -20]] as const;
const CONSONANT_SEC: Record<Syllable, number> = { a: 0, da: 0.045, la: 0.06, ta: 0.06, sa: 0.09 };
/** Quem canta depressa encurta a consoante: ela nunca passa desta parte da nota. */
const MAX_CONSONANT_SHARE = 0.35;
const HARMONICS = 40;
/** Altura e formantes são recalculados a cada bloco de amostras; por amostra ficaria lento demais. */
const BLOCK = 32;

const consonantSec = (note: SungNote | undefined): number =>
  note ? Math.min(CONSONANT_SEC[note.syllable ?? "a"], note.durationSec * MAX_CONSONANT_SHARE) : 0;

function formantGain(hz: number): number {
  let gain = 0.02;
  for (const [center, width, db] of FORMANTS) gain += fromDb(db) / (1 + ((hz - center) / width) ** 2);
  return gain;
}

/** Ruído com mais energia nos graves, como o de um quarto com computador ligado. */
export function addNoise(samples: Float32Array, rms: number, seed = 1): void {
  const next = random(seed);
  const noise = new Float32Array(samples.length);
  let low = 0, sum = 0;
  for (let i = 0; i < noise.length; i++) {
    const white = next() * 2 - 1;
    low = 0.95 * low + 0.05 * white;
    noise[i] = low * 3 + white * 0.4;
    sum += noise[i]! ** 2;
  }
  const scale = rms / Math.sqrt(sum / Math.max(1, noise.length));
  for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! + noise[i]! * scale;
}

export function sing(notes: SungNote[], options: VoiceOptions = {}): Recording {
  const { sampleRate = 48000, snrDb = 40, vibratoSemitones = 0, vibratoHz = 5.8, scoopSemitones = 0, scoopSec = 0.06, glideSec = 0.03, secondHarmonicDb = 0, tailSec = 0.3, seed = 7 } = options;
  const next = random(seed);
  const end = Math.max(...notes.map((n) => n.startSec + n.durationSec));
  const samples = new Float32Array(Math.ceil((end + tailSec) * sampleRate));
  const phase = new Float64Array(HARMONICS), step = new Float64Array(HARMONICS), gain = new Float64Array(HARMONICS);
  notes.forEach((note, index) => {
    const previous = notes[index - 1], following = notes[index + 1];
    const legato = previous !== undefined && note.startSec - (previous.startSec + previous.durationSec) < 0.005;
    const flowsOn = following !== undefined && following.startSec - (note.startSec + note.durationSec) < 0.005;
    const syllable = note.syllable ?? "a";
    const consonant = consonantSec(note);
    const level = note.level ?? 1;
    const voicedFrom = note.startSec - (syllable === "la" || syllable === "da" ? consonant : 0);
    const voicedTo = note.startSec + note.durationSec - (flowsOn ? consonantSec(following) : 0);
    const holds = flowsOn && consonantSec(following) === 0;
    const last = Math.min(samples.length, Math.round(voicedTo * sampleRate));
    for (let block = Math.max(0, Math.round(voicedFrom * sampleRate)); block < last; block += BLOCK) {
      const t = block / sampleRate - note.startSec;
      let midi = note.midi + (next() - 0.5) * 0.05;
      if (legato && t < glideSec / 2) midi = previous.midi + (note.midi - previous.midi) * Math.max(0, t / glideSec + 0.5);
      else if (flowsOn && consonantSec(following) === 0 && t > note.durationSec - glideSec / 2) midi += (following.midi - note.midi) * ((t - note.durationSec) / glideSec + 0.5);
      else if (!legato && t < scoopSec) midi -= scoopSemitones * (1 - Math.max(0, t) / scoopSec);
      if (t > 0.15) midi += vibratoSemitones * Math.min(1, (t - 0.15) / 0.1) * Math.sin(2 * Math.PI * vibratoHz * t);
      const hz = midiToHz(midi);
      // Consoante sonora: o "l" fecha os formantes; o "d" quase cala a voz.
      const mouth = t >= 0 ? 1 : syllable === "la" ? 0.2 : 0.04;
      const low = t < 0 && syllable === "la" ? 0.6 : mouth;
      for (let h = 1; h <= HARMONICS; h++) {
        step[h - 1] = (2 * Math.PI * h * hz) / sampleRate;
        gain[h - 1] = h * hz < 4500 ? h ** -0.9 * (h === 2 ? fromDb(secondHarmonicDb) : 1) * (h * hz < 400 ? low : mouth) * formantGain(h * hz) : 0;
      }
      const rise = consonant > 0 || legato ? 1 : Math.min(1, t / 0.025);
      const fall = holds ? 1 : Math.min(1, (voicedTo - block / sampleRate) / 0.04);
      const amplitude = 0.16 * level * Math.max(0, Math.min(rise, fall));
      for (let i = block; i < Math.min(last, block + BLOCK); i++) {
        let value = 0;
        for (let h = 0; h < HARMONICS && gain[h]! > 0; h++) {
          phase[h] = phase[h]! + step[h]!;
          value += Math.sin(phase[h]!) * gain[h]!;
        }
        samples[i] = samples[i]! + value * amplitude;
      }
    }
    const noiseSec = syllable === "ta" ? Math.min(0.02, consonant) : syllable === "sa" ? consonant : syllable === "da" ? 0.008 : 0;
    addBurst(samples, sampleRate, note.startSec - noiseSec, noiseSec, 0.05 * level, 0.9, next);
  });
  if (Number.isFinite(snrDb)) addNoise(samples, 0.03 * fromDb(-snrDb), seed + 1);
  return { samples, sampleRate };
}

/** Ruído com caimento no fim. brightness perto de 1 deixa só os agudos; 0 deixa o ruído cheio. */
function addBurst(samples: Float32Array, sampleRate: number, startSec: number, durationSec: number, peak: number, brightness: number, next: () => number): void {
  const from = Math.round(startSec * sampleRate), length = Math.round(durationSec * sampleRate);
  let before = 0;
  for (let i = 0; i < length; i++) {
    const white = next() * 2 - 1;
    const value = white - brightness * before;
    before = white;
    const envelope = Math.min(1, i / (0.002 * sampleRate)) * Math.min(1, (length - i) / (0.4 * length));
    const at = from + i;
    if (at >= 0 && at < samples.length) samples[at] = samples[at]! + value * peak * envelope;
  }
}

/** Fala de mentira: sílabas curtas em que a altura nunca para, com pausas entre os grupos. O tom desce até o fim de cada frase. */
export function speak(spans: readonly [startSec: number, seconds: number][], seed = 3): Recording {
  const next = random(seed), notes: SungNote[] = [], kinds: Syllable[] = ["la", "ta", "sa", "da", "a"];
  for (const [startSec, seconds] of spans) for (let at = startSec; at < startSec + seconds; at += 0.12 + next() * 0.15) {
    const words = 4 + Math.floor(next() * 5);
    for (let k = 0; k < words && at < startSec + seconds; k++) {
      const durationSec = 0.07 + next() * 0.1;
      notes.push({ midi: 50 + 5 * (1 - k / words) + next() * 7 - 3.5, startSec: at, durationSec, syllable: kinds[Math.floor(next() * kinds.length)]!, level: 0.6 + next() * 0.4 });
      at += durationSec + (next() < 0.5 ? 0.05 : 0);
    }
  }
  return sing(notes, { glideSec: 0.12, scoopSemitones: 1.5, scoopSec: 0.05 });
}
/** Duas gravações ao mesmo tempo. */
export const mix = (a: Recording, b: Recording): Recording => ({ sampleRate: a.sampleRate, samples: Float32Array.from({ length: Math.max(a.samples.length, b.samples.length) }, (_, i) => (a.samples[i] ?? 0) + (b.samples[i] ?? 0)) });

export type MouthSound = "tum" | "pum" | "pa" | "ka" | "ts" | "tsss";
export interface MouthHit { sound: MouthSound; startSec: number; level?: number }

export function beatbox(hits: MouthHit[], options: { sampleRate?: number; snrDb?: number; voiceHz?: number; seed?: number } = {}): Recording {
  const { sampleRate = 48000, snrDb = 35, voiceHz = 120, seed = 11 } = options;
  const next = random(seed);
  const samples = new Float32Array(Math.ceil((Math.max(...hits.map((h) => h.startSec)) + 0.8) * sampleRate));
  for (const { sound, startSec, level = 1 } of hits) {
    const vary = (): number => 0.85 + 0.3 * next();
    if (sound === "ts" || sound === "tsss") {
      addBurst(samples, sampleRate, startSec, (sound === "ts" ? 0.07 : 0.3) * vary(), 0.16 * level, 0.97, next);
      continue;
    }
    const kick = sound === "tum" || sound === "pum";
    addBurst(samples, sampleRate, startSec, (sound === "ka" ? 0.025 : 0.01) * vary(), (kick ? 0.05 : 0.2) * level, sound === "pum" ? 0 : 0.6, next);
    const decay = (kick ? 0.07 : 0.045) * vary(), base = voiceHz * vary() * (kick ? 0.8 : 1);
    let phase = 0;
    for (let i = 0; i < 0.35 * sampleRate; i++) {
      const t = i / sampleRate;
      const hz = base * (1 + (kick ? 0.8 : 0.1) * Math.exp(-t / 0.03));
      phase += hz / sampleRate;
      let value = 0;
      for (let h = 1; h <= 25 && h * hz < 4000; h++) value += Math.sin(2 * Math.PI * h * phase) / h * (kick ? 1 / (1 + ((h * hz) / 220) ** 3) : formantGain(h * hz) * 1.6);
      const at = Math.round(startSec * sampleRate) + i;
      if (at < samples.length) samples[at] = samples[at]! + value * 0.35 * level * Math.min(1, t / 0.006) * Math.exp(-t / decay);
    }
  }
  addNoise(samples, 0.05 * fromDb(-snrDb), seed + 1);
  return { samples, sampleRate };
}

/** Compara o que saiu com o que foi cantado: até 50 cents e 50 ms, a tolerância usual na área. */
export function matchNotes(found: { midi: number; startSec: number }[], sung: SungNote[]): { hits: number; recall: number; precision: number } {
  const free = new Set(found);
  let hits = 0;
  for (const note of sung) {
    const match = [...free].find((f) => Math.abs(f.midi - note.midi) <= 0.5 && Math.abs(f.startSec - note.startSec) <= 0.05);
    if (match) { hits++; free.delete(match); }
  }
  return { hits, recall: hits / sung.length, precision: found.length === 0 ? 0 : hits / found.length };
}

/** Frase com as notas dadas, em sequência, todas com a mesma duração. */
export const phrase = (midis: number[], noteSec: number, syllable: Syllable, startSec = 0.3): SungNote[] =>
  midis.map((midi, i) => ({ midi, startSec: startSec + i * noteSec, durationSec: noteSec, syllable }));
