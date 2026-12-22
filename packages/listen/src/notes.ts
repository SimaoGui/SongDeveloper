import { hzToMidi, midiToHz } from "@songdev/core";
import { biquad, clamp, finiteSamples, median, quantile, rmsEnvelope, toDb } from "./dsp.ts";
import { HOP_SEC, MAX_HZ, MIN_HZ, trackPitch } from "./pitch.ts";
import type { DetectedNote, PitchFrame, Recording } from "./types.ts";

/** Fragmentos menores que isto não são notas. */
export const MIN_NOTE_SEC = 0.07;
/** Falhas do detector menores que isto, sem queda de volume, não cortam a nota. */
const BRIDGE_SEC = 0.05;
/**
 * Queda média de volume (dB) dos dois lados que conta como nova articulação ("da-da", "la-la").
 * Medida só nas faixas das consoantes: ali "l", "r" e "m" caem de 6 a 17 dB, e o vibrato mexe de 1 a 3 dB.
 */
export const DIP_DB = 6;
/** Dentro do vibrato o volume também balança, então a queda precisa ser mais clara. */
const VIBRATO_DIP_DB = 12;
/** Queda mínima em cada uma das duas faixas. */
const BAND_DIP_DB = 3;
/** As duas faixas precisam cair juntas: o vibrato leva um harmônico por vez para fora de um formante, e só uma cai. */
const CONSONANT_BANDS_HZ = [[1200, 2500], [2500, 5000]] as const;
/** A consoante cai e volta dentro desta distância; respirar é mais lento. */
const DIP_SPAN_SEC = 0.15;
/** Custo de trocar de nota, em semitons × quadros. Maior = menos notas; vibrato exige pelo menos 3. */
export const CHANGE_COST = 6;
/** Desvio máximo contado por quadro, para um erro de oitava não valer mais que uma nota. */
const MAX_FRAME_ERROR = 3;
const BINS_PER_SEMITONE = 5;
/** Notas coladas mais próximas que isto, em semitons, são a mesma nota oscilando. */
export const SAME_NOTE_SEMITONES = 0.6;
/** Deslize colado em uma nota bem mais longa: é o caminho até ela, não outra nota. */
const GLIDE_MAX_SEC = 0.25;
const GLIDE_LENGTH_RATIO = 0.4;
const GLIDE_REACH_SEMITONES = 1.6;
/** Murmúrio de "m", "n" ou "g" colado em uma nota pelo menos 10 dB mais forte. */
const MURMUR_MAX_SEC = 0.16;
const MURMUR_LEVEL_RATIO = 0.32;
const MURMUR_GAP_SEC = 0.06;
/** Variação no miolo abaixo da qual o trecho é um patamar, portanto nota, mesmo curto. */
const PLATEAU_SEMITONES = 0.3;
/** A altura só aparece quando a voz já enche a janela; o início da nota é procurado no volume, até esta distância. */
const ONSET_REACH_SEC = 0.06;
const ONSET_BELOW_NOTE_DB = 8;
const VOICE_BAND_HZ = [80, 1000] as const;
/** Vibrato: pelo menos 4 meias-voltas seguidas, de 45 a 120 ms cada, em torno de uma altura quase parada. */
const VIBRATO_PERIOD_SEC = 0.18;
const VIBRATO_HALF_CYCLE_SEC = [0.045, 0.125] as const;
const VIBRATO_MIN_HALF_CYCLES = 4;
const VIBRATO_MIN_SEMITONES = 0.2;
const VIBRATO_MAX_DRIFT = 1;
/** Um quadro é estável quando está a até isto do centro da nota. */
const STABLE_SEMITONES = 0.6;
const OCTAVE = 12;
/** Só um salto de oitava mais curto que isto, que volta à mesma nota, é erro do detector; mais longo é canto. */
const OCTAVE_ERROR_MAX_SEC = 0.1;

/** Trecho [from, to) de quadros. joined: colado no anterior, sem consoante nem pausa entre eles. */
interface Segment { from: number; to: number; joined: boolean; center: number }

export function detectNotes({ samples, sampleRate }: Recording): DetectedNote[] {
  const rec = { samples: finiteSamples(samples), sampleRate };
  return notesFromPitch(rec, trackPitch(rec));
}

/** Separa a curva de altura em notas. Exposta para quem já tem a curva e não quer medir duas vezes. */
export function notesFromPitch(rec: Recording, frames: PitchFrame[]): DetectedNote[] {
  if (frames.length === 0) return [];
  const midi = Float64Array.from(frames, (f) => (f.hz === null ? NaN : hzToMidi(f.hz)));
  fixOctaveJumps(midi);
  const vibrato = flattenVibrato(midi);
  const consonants = CONSONANT_BANDS_HZ.map(([low, high]) => bandEnvelope(rec, frames.length, low, high));
  const segments: Segment[] = [];
  for (const phrase of splitPhrases(midi, consonants, vibrato)) segments.push(...splitByPitch(midi, phrase));
  const notes = alignStarts(midi, mergeFragments(midi, segments), bandEnvelope(rec, frames.length, ...VOICE_BAND_HZ), consonants);
  const loudest = quantile(frames.map((f) => (f.hz === null ? 0 : f.rms)), 0.99) || 1;
  // Alinhar o início pode encurtar a nota, por isso o mínimo é conferido de novo aqui.
  const longEnough = notes.filter((segment) => frameCount(segment) >= Math.round(MIN_NOTE_SEC / HOP_SEC));
  return dropMurmurs(longEnough.map((segment) => describe(frames, midi, segment, loudest)));
}

function dropMurmurs(notes: DetectedNote[]): DetectedNote[] {
  const covers = (loud: DetectedNote | undefined, gap: number, level: number): boolean =>
    loud !== undefined && gap <= MURMUR_GAP_SEC && level < loud.level * MURMUR_LEVEL_RATIO;
  return notes.filter((note, i) => {
    if (note.durationSec > MURMUR_MAX_SEC) return true;
    const before = notes[i - 1], after = notes[i + 1];
    const end = note.startSec + note.durationSec;
    return !covers(after, (after?.startSec ?? 0) - end, note.level)
      && !covers(before, note.startSec - (before ? before.startSec + before.durationSec : 0), note.level);
  });
}

/** Erros de oitava isolados: um trecho curto que salta ±12 e volta para a mesma região. */
function fixOctaveJumps(midi: Float64Array): void {
  const reach = Math.round(OCTAVE_ERROR_MAX_SEC / HOP_SEC);
  const original = midi.slice();
  for (let i = 0; i < midi.length; i++) {
    const value = original[i]!;
    if (Number.isNaN(value)) continue;
    const around: number[] = [];
    for (let j = Math.max(0, i - reach); j <= Math.min(midi.length - 1, i + reach); j++) {
      if (j !== i && !Number.isNaN(original[j]!)) around.push(original[j]!);
    }
    if (around.length < reach / 2) continue;
    const jump = value - median(around);
    for (const shift of [OCTAVE, -OCTAVE]) if (Math.abs(jump - shift) < 1.5) midi[i] = value - shift;
  }
}

/**
 * Troca o vibrato pela altura em torno da qual ele gira e devolve 1 nos quadros em que havia vibrato.
 * Escadas rápidas não entram: nelas a média anda.
 */
function flattenVibrato(midi: Float64Array): Uint8Array {
  const vibrato = new Uint8Array(midi.length);
  const half = Math.round(VIBRATO_PERIOD_SEC / HOP_SEC / 2);
  const mean = midi.map((value, i) => {
    if (Number.isNaN(value)) return NaN;
    let sum = 0, count = 0;
    for (let j = i - half; j <= i + half; j++) {
      const v = midi[j];
      if (v !== undefined && !Number.isNaN(v)) { sum += v; count++; }
    }
    return sum / count;
  });
  const [minHalf, maxHalf] = VIBRATO_HALF_CYCLE_SEC.map((sec) => sec / HOP_SEC) as [number, number];
  let runStart = 0, cycles = 0;
  const closeRun = (end: number): void => {
    if (cycles >= VIBRATO_MIN_HALF_CYCLES) {
      for (let i = runStart; i < end; i++) midi[i] = mean[i]!;
      vibrato.fill(1, runStart, end);
    }
    cycles = 0;
  };
  for (let from = 0; from < midi.length;) {
    const side = Math.sign(midi[from]! - mean[from]!);
    let to = from + 1, peak = Math.abs(midi[from]! - mean[from]!);
    while (to < midi.length && Math.sign(midi[to]! - mean[to]!) === side) {
      peak = Math.max(peak, Math.abs(midi[to]! - mean[to]!));
      to++;
    }
    const middle = (from + to) >> 1;
    const drift = Math.abs((mean[middle + half] ?? NaN) - (mean[middle - half] ?? NaN));
    const swings = to - from >= minHalf && to - from <= maxHalf && peak >= VIBRATO_MIN_SEMITONES && !(drift > VIBRATO_MAX_DRIFT);
    if (swings) {
      if (cycles === 0) runStart = from;
      cycles++;
    } else closeRun(from);
    from = to;
  }
  closeRun(midi.length);
  return vibrato;
}

/** Volume de uma faixa de frequência em cada quadro, em dB. */
function bandEnvelope({ samples, sampleRate }: Recording, count: number, lowHz: number, highHz: number): Float64Array {
  const band = biquad(biquad(samples, sampleRate, "high", lowHz), sampleRate, "low", highHz);
  const envelope = rmsEnvelope(band, HOP_SEC * sampleRate, Math.round(0.025 * sampleRate), count);
  const floor = quantile(envelope, 0.95) * 0.01;
  return envelope.map((v) => toDb(v + floor));
}

/** Leva o início das notas que vêm depois de silêncio ou consoante para onde a vogal realmente entra. */
function alignStarts(midi: Float64Array, segments: Segment[], volume: Float64Array, consonants: Float64Array[]): Segment[] {
  const reach = Math.round(ONSET_REACH_SEC / HOP_SEC);
  return segments.map((segment, i) => {
    if (segment.joined) return segment;
    let { from } = segment;
    if (from > 0 && Number.isNaN(midi[from - 1]!)) {
      const threshold = median(volume.subarray(from, Math.min(segment.to, from + 2 * reach))) - ONSET_BELOW_NOTE_DB;
      const earliest = Math.max(segments[i - 1]?.to ?? 0, from - reach);
      if (volume[from]! >= threshold) while (from > earliest && volume[from - 1]! >= threshold) from--;
      else while (from < segment.from + reach / 2 && volume[from]! < threshold) from++;
    }
    // Um "l" ou "m" no começo da frase também tem altura, mas a nota se ouve na vogal.
    const vowel = vowelStart(consonants, from);
    return { ...segment, from: Math.min(vowel, Math.max(from, segment.to - MIN_NOTE_SEC / HOP_SEC)) };
  });
}

/** Quanto o volume cai no quadro i em relação ao que há dos dois lados, em dB. */
function dipDepth(envelope: Float64Array, i: number): number {
  const span = Math.round(DIP_SPAN_SEC / HOP_SEC);
  let left = -Infinity, right = -Infinity;
  for (let d = 1; d <= span; d++) {
    left = Math.max(left, envelope[i - d] ?? -Infinity);
    right = Math.max(right, envelope[i + d] ?? -Infinity);
  }
  return Math.min(left, right) - envelope[i]!;
}

/** Onde começa a vogal depois da consoante no quadro dip: o volume já voltou pela metade nas duas faixas. */
function vowelStart(consonants: Float64Array[], dip: number): number {
  const span = Math.round(DIP_SPAN_SEC / HOP_SEC);
  const peaks = consonants.map((envelope) => Math.max(...envelope.subarray(dip, dip + span + 1)));
  if (consonants.some((envelope, b) => peaks[b]! - envelope[dip]! < DIP_DB)) return dip;
  let i = dip;
  for (const [b, envelope] of consonants.entries()) {
    const target = (envelope[dip]! + peaks[b]!) / 2;
    while (i + 1 < envelope.length && i - dip < span && envelope[i + 1]! < target) i++;
  }
  return i;
}

/** Trechos cantados sem interrupção: corta em pausas, consoantes surdas e quedas rápidas de volume. */
function splitPhrases(midi: Float64Array, consonants: Float64Array[], vibrato: Uint8Array): Segment[] {
  const depth = midi.map((_, i) => {
    const dips = consonants.map((envelope) => dipDepth(envelope, i));
    return Math.min(...dips) < BAND_DIP_DB ? 0 : dips.reduce((sum, dip) => sum + dip, 0) / dips.length;
  });
  const isCut = (i: number): boolean => {
    if (depth[i]! < (vibrato[i] ? VIBRATO_DIP_DB : DIP_DB)) return false;
    for (let d = 1; d <= 4; d++) if ((depth[i - d] ?? 0) > depth[i]! || (depth[i + d] ?? 0) >= depth[i]!) return false;
    return true;
  };
  const phrases: Segment[] = [];
  let from = -1, last = -1;
  const close = (): void => {
    if (from >= 0) phrases.push({ from, to: last + 1, joined: false, center: 0 });
    from = -1;
  };
  for (let i = 0; i < midi.length; i++) {
    if (isCut(i)) {
      close();
      i = vowelStart(consonants, i);
      continue;
    }
    if (Number.isNaN(midi[i]!)) continue;
    if (from >= 0 && i - last > BRIDGE_SEC / HOP_SEC) close();
    if (from < 0) from = i;
    last = i;
  }
  close();
  return phrases;
}

/**
 * Aproxima a curva por patamares: minimiza o desvio de cada quadro mais um custo por troca de nota.
 * O vibrato não paga o custo da troca; uma nota nova, mesmo curta, paga.
 */
function splitByPitch(midi: Float64Array, phrase: Segment): Segment[] {
  const low = Math.floor(hzToMidi(MIN_HZ)) - 1;
  const bins = (Math.ceil(hzToMidi(MAX_HZ)) + 1 - low) * BINS_PER_SEMITONE;
  const length = phrase.to - phrase.from;
  const cost = new Float64Array(bins);
  const cameFrom = new Int16Array(length * bins);
  let best = 0;
  for (let t = 0; t < length; t++) {
    const value = midi[phrase.from + t]!;
    const jump = t === 0 ? Infinity : cost[best]! + CHANGE_COST;
    let nextBest = 0;
    for (let b = 0; b < bins; b++) {
      const stay = cost[b]!;
      cameFrom[t * bins + b] = stay <= jump ? b : best;
      const error = Number.isNaN(value) ? 0 : Math.min(MAX_FRAME_ERROR, Math.abs(value - low - b / BINS_PER_SEMITONE));
      cost[b] = Math.min(stay, jump) + error;
      if (cost[b]! < cost[nextBest]!) nextBest = b;
    }
    best = nextBest;
  }
  const segments: Segment[] = [];
  let to = length, bin = best;
  for (let t = length - 1; t >= 0; t--) {
    const previous = cameFrom[t * bins + bin]!;
    if (t > 0 && previous === bin) continue;
    segments.unshift({ from: phrase.from + t, to: phrase.from + to, joined: t > 0, center: 0 });
    to = t;
    bin = previous;
  }
  for (const s of segments) s.center = centerOf(midi, s);
  return segments;
}

/** Mediana do miolo da nota, sem o ataque e a saída, onde a voz ainda desliza. */
function centerOf(midi: Float64Array, { from, to }: Segment): number {
  const trim = Math.floor((to - from) * 0.2);
  const values = (a: number, b: number): Float64Array => midi.subarray(a, b).filter((v) => !Number.isNaN(v));
  const middle = values(from + trim, to - trim);
  return median(middle.length > 0 ? middle : values(from, to));
}

const frameCount = (s: Segment): number => s.to - s.from;

function stableFrames(midi: Float64Array, s: Segment): number {
  let count = 0;
  for (let i = s.from; i < s.to; i++) if (Math.abs(midi[i]! - s.center) <= STABLE_SEMITONES) count++;
  return count;
}

/** Trecho curto que ainda desliza, colado em uma nota bem mais longa. */
function isGlideInto(midi: Float64Array, glide: Segment, note: Segment | undefined, reach = GLIDE_REACH_SEMITONES): boolean {
  if (!note || frameCount(glide) > GLIDE_MAX_SEC / HOP_SEC || frameCount(glide) > frameCount(note) * GLIDE_LENGTH_RATIO) return false;
  if (Math.abs(glide.center - note.center) > reach) return false;
  const trim = Math.floor(frameCount(glide) * 0.2);
  const middle = midi.subarray(glide.from + trim, glide.to - trim).filter((v) => !Number.isNaN(v));
  return Math.max(...middle) - Math.min(...middle) > PLATEAU_SEMITONES;
}

/** O deslize pertence à nota de que parte ou à que chega; no meio de um salto grande, fica com a que chega. */
function glideTarget(midi: Float64Array, segments: Segment[], i: number): -1 | 0 | 1 {
  const glide = segments[i]!;
  const before = glide.joined ? segments[i - 1] : undefined;
  const after = segments[i + 1]?.joined ? segments[i + 1] : undefined;
  if (isGlideInto(midi, glide, after)) return 1;
  if (isGlideInto(midi, glide, before)) return -1;
  const passing = before && after && (glide.center - before.center) * (after.center - glide.center) > 0;
  return passing && isGlideInto(midi, glide, before, Infinity) && isGlideInto(midi, glide, after, Infinity) ? 1 : 0;
}

/** Trecho no meio de uma nota que o detector mediu uma oitava fora. */
function isOctaveError(segments: Segment[], i: number): boolean {
  const before = segments[i - 1], current = segments[i]!, after = segments[i + 1];
  if (!before || !after || !current.joined || !after.joined || Math.abs(before.center - after.center) > 1.5) return false;
  const jump = Math.abs(current.center - (before.center + after.center) / 2);
  return Math.abs(jump - OCTAVE) < 1 && frameCount(current) < OCTAVE_ERROR_MAX_SEC / HOP_SEC;
}

/** Junta oscilações da mesma nota e devolve deslizes curtos à nota vizinha; o que sobra curto demais sai. */
function mergeFragments(midi: Float64Array, input: Segment[]): Segment[] {
  const segments = input.slice();
  const minFrames = Math.round(MIN_NOTE_SEC / HOP_SEC);
  const isShort = (s: Segment): boolean => stableFrames(midi, s) < minFrames - 1;
  const mergeAt = (i: number): void => {
    const a = segments[i]!, b = segments[i + 1]!;
    const merged = { from: a.from, to: b.to, joined: a.joined, center: 0 };
    merged.center = frameCount(a) >= frameCount(b) ? a.center : b.center;
    segments.splice(i, 2, merged);
    if (!isShort(a) && !isShort(b)) merged.center = centerOf(midi, merged);
  };
  for (let i = 1; i + 1 < segments.length; i++) {
    if (!isOctaveError(segments, i)) continue;
    const shift = segments[i]!.center > segments[i - 1]!.center ? OCTAVE : -OCTAVE;
    for (let k = segments[i]!.from; k < segments[i]!.to; k++) midi[k] = midi[k]! - shift;
    segments[i]!.center -= shift;
  }
  for (let i = 0; i + 1 < segments.length;) {
    const a = segments[i]!, b = segments[i + 1]!;
    if (b.joined && Math.abs(a.center - b.center) < SAME_NOTE_SEMITONES) { mergeAt(i); i = Math.max(0, i - 1); } else i++;
  }
  for (let i = 0; i < segments.length; i++) {
    const target = glideTarget(midi, segments, i);
    if (target === 0) continue;
    mergeAt(target === 1 ? i : i - 1);
    i -= target === 1 ? 1 : 2;
  }
  for (let i = 0; i < segments.length;) {
    const current = segments[i]!;
    if (!isShort(current)) { i++; continue; }
    const next = segments[i + 1];
    // O deslize costuma vir antes da nota a que pertence.
    if (next?.joined) mergeAt(i);
    else if (current.joined && i > 0) { mergeAt(i - 1); i--; }
    else if (frameCount(current) < minFrames || stableFrames(midi, current) < minFrames / 2) segments.splice(i, 1);
    else i++;
  }
  return segments;
}

function describe(frames: PitchFrame[], midi: Float64Array, s: Segment, loudest: number): DetectedNote {
  const inside = frames.slice(s.from, s.to);
  const clarity = median(inside.map((f) => f.clarity));
  const stability = stableFrames(midi, s) / frameCount(s);
  return {
    midi: s.center,
    hz: midiToHz(s.center),
    startSec: s.from * HOP_SEC,
    durationSec: frameCount(s) * HOP_SEC,
    confidence: clamp(clarity * (0.4 + 0.6 * stability), 0, 1),
    level: clamp(quantile(inside.map((f) => f.rms), 0.75) / loudest, 0, 1),
  };
}
