import { hzToMidi } from "@songdev/core";
import { PitchDetector } from "pitchy";
import { biquad, clamp, Filter, finiteSamples, Growing, quantile } from "./dsp.ts";
import { removeMainsHum } from "./hum.ts";
import type { PitchFrame, Recording } from "./types.ts";

export const LIVE_FRAME_SIZE = 2048;
export const HOP_SEC = 0.01;
/** Faixa cantável aceita. */
export const MIN_HZ = 65;
export const MAX_HZ = 1100;
/** Clareza mínima (0 a 1) para dizer que o quadro tem altura. */
export const MIN_CLARITY = 0.8;
/** Passagens rápidas borram a janela: colado em um quadro claro, basta esta clareza para a nota não falhar no meio. */
const LINKED_CLARITY = 0.6;
/** Volume abaixo do qual nem vale medir (cerca de -70 dBFS). */
const MIN_RMS = 0.0003;
/** Se nem o trecho mais forte chega aqui (-62 dBFS), só há silêncio. */
const MIN_VOICE_RMS = 0.0008;
/** Entre o limite acima e este (-48 dBFS) pode ser voz baixa ou o zumbido da sala; só a voz varia de volume pelo menos tantas vezes. */
const SOFT_VOICE_RMS = 0.004;
const SOFT_VOICE_CONTRAST = 3;
/** Corta o que está 34 dB abaixo do trecho forte. */
const LOUD_GATE = 0.02;
/** Quanto a voz precisa passar do ruído de fundo da gravação. */
const NOISE_MARGIN = 1.5;
/** Consoantes também não têm altura e são fortes: o ruído medido nunca corta acima de 24 dB abaixo do trecho forte. */
const NOISE_GATE_LIMIT = 0.06;
/** Quadro com clareza abaixo disto é ruído, e serve para medir o ruído de fundo. */
const NOISE_CLARITY = 0.5;
/** Acima disto ficam sopro, chiado e formantes que o vibrato embaralha; a fundamental passa inteira. */
const LOWPASS_HZ = 1000;
const HIGHPASS_HZ = 55;
/**
 * Primeiro pico da autocorrelação acima desta fração do maior vence (constante k do método McLeod).
 * Baixo de propósito: perto do fim da janela há picos falsos altos, que com k = 0,9 escondem o período de vozes com vibrato.
 */
const PEAK_RATIO = 0.8;
/** O k baixo às vezes para na metade do período, então cada quadro guarda também estes múltiplos do que achou. */
const PERIOD_MULTIPLES = [0.5, 2, 3, 4] as const;
/** O filtro deixa só até 1 kHz, então conferir um múltiplo dispensa parte das amostras. */
const CHECK_STRIDE = 4;

/** Custo de escolher um período mais longo que o primeiro achado: sem ele, o dobro do período empata sempre. */
const LONGER_PERIOD_COST = 0.5;
const MAX_CANDIDATE_COST = 3;
/** Sobra tolerada em qualquer período: abaixo dela, um zumbido fraco escolheria o período que o explica melhor que a voz. */
const RESIDUAL_FLOOR = 0.05;
/** Custo por semitom entre quadros vizinhos: quadros duvidosos seguem os vizinhos seguros. */
const JUMP_COST = 0.25;
/** Depois de uma pausa destas, a altura anterior não influencia mais. */
const FORGET_SEC = 0.06;

/** Período possível de um quadro. clarity é a semelhança do som com ele mesmo um período depois. */
interface Candidate { hz: number; clarity: number; cost: number }

let detector: PitchDetector<Float32Array> | undefined;

/** Períodos possíveis do quadro, do mais provável segundo o McLeod aos seus múltiplos. */
function candidatesOf(frame: Float32Array, sampleRate: number): Candidate[] {
  if (!detector) {
    detector = PitchDetector.forFloat32Array(LIVE_FRAME_SIZE);
    detector.clarityThreshold = PEAK_RATIO;
  }
  const [firstHz, firstClarity] = detector.findPitch(frame, sampleRate);
  let first = { lag: sampleRate / firstHz, value: clamp(firstClarity, 0, 1) };
  const longest = sampleRate / MIN_HZ, shortest = sampleRate / MAX_HZ;
  // Período longo demais é um pico falso do fim da janela: procura de novo só na faixa cantável.
  if (!(firstHz > 0) || !Number.isFinite(firstClarity) || first.lag > longest) first = searchPeriod(frame, shortest, longest);
  const peaks = [{ ...first, longer: false }];
  for (const multiple of PERIOD_MULTIPLES) {
    const lag = first.lag * multiple;
    if (lag >= shortest && lag <= longest) peaks.push({ ...peakNear(frame, lag), longer: multiple > 1 });
  }
  const best = Math.max(...peaks.map((p) => p.value));
  // Assobio acima da faixa: os múltiplos do período explicam o som igualmente bem, mas dariam notas que ninguém fez.
  if (first.lag < shortest && first.value >= best * 0.98) return [];
  return peaks
    .filter((p) => p.lag >= shortest && p.lag <= longest)
    .map(({ lag, value, longer }) => ({
      hz: sampleRate / lag,
      clarity: value,
      // O que cada período deixa sem explicar, comparado ao melhor. O ruído atrapalha todos por igual e não muda a escolha.
      cost: Math.min(MAX_CANDIDATE_COST, (1 - value) / (1 - best + RESIDUAL_FLOOR)) + (longer ? LONGER_PERIOD_COST : 0),
    }));
}

function searchPeriod(frame: Float32Array, shortest: number, longest: number): { lag: number; value: number } {
  const step = 3;
  const lags: number[] = [], values: number[] = [];
  for (let lag = Math.ceil(shortest); lag <= longest; lag += step) {
    lags.push(lag);
    values.push(similarity(frame, lag, CHECK_STRIDE * 2));
  }
  const threshold = Math.max(...values) * PEAK_RATIO;
  const top = values.findIndex((v, i) => v >= threshold && v >= (values[i - 1] ?? Infinity) && v >= (values[i + 1] ?? Infinity));
  return top < 0 || threshold <= 0 ? { lag: longest, value: 0 } : peakNear(frame, lags[top]!);
}

/** Pico da semelhança em torno de lag amostras (NSDF de McLeod), com precisão menor que uma amostra. */
function peakNear(frame: Float32Array, lag: number): { lag: number; value: number } {
  const reach = Math.max(2, Math.round(lag * 0.02));
  const center = Math.round(lag);
  const values: number[] = [];
  let top = 0;
  for (let k = -reach; k <= reach; k++) {
    values.push(similarity(frame, center + k, CHECK_STRIDE));
    if (values.at(-1)! > values[top]!) top = values.length - 1;
  }
  const a = values[top - 1], b = values[top]!, c = values[top + 1];
  const curve = a === undefined || c === undefined ? 0 : a - 2 * b + c;
  const shift = curve < 0 ? (a! - c!) / (2 * curve) : 0;
  return { lag: center - reach + top + shift, value: clamp(b, 0, 1) };
}

function similarity(frame: Float32Array, lag: number, stride: number): number {
  let product = 0, energy = 0;
  for (let i = 0; i + lag < frame.length; i += stride) {
    const a = frame[i]!, b = frame[i + lag]!;
    product += a * b;
    energy += a * a + b * b;
  }
  return energy > 0 ? (2 * product) / energy : 0;
}

function frameRms(frame: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i]! * frame[i]!;
  return Math.sqrt(sum / frame.length);
}

export function trackPitch({ samples, sampleRate }: Recording): PitchFrame[] {
  if (samples.length === 0 || !(sampleRate > 0)) return [];
  const tracker = new PitchTracker(sampleRate);
  tracker.add(samples);
  return tracker.finish();
}

/** Mede a altura de uma gravação que ainda está chegando. O resultado é o mesmo de medir tudo no fim. */
export class PitchTracker {
  readonly #filters: Filter[];
  readonly #sound = new Growing();
  readonly #frame = new Float32Array(LIVE_FRAME_SIZE);
  #levels: number[] = [];
  /** Vazio onde o quadro pareceu fraco demais para valer a conta. */
  #candidates: (Candidate[] | undefined)[] = [];
  #loudest = 0;

  constructor(readonly sampleRate: number) {
    this.#filters = [Filter.pass("high", sampleRate, HIGHPASS_HZ), Filter.pass("low", sampleRate, LOWPASS_HZ)];
  }

  add(samples: Float32Array): void {
    this.#sound.push(this.#filters.reduce((sound, filter) => filter.run(sound), finiteSamples(samples)));
  }

  /** Adianta a parte demorada nos quadros que já têm todo o som de que precisam. */
  advance(): void {
    const sound = this.#sound.all;
    for (let k = this.#levels.length; this.#startOf(k) + LIVE_FRAME_SIZE <= sound.length; k++) {
      this.#load(sound, k);
      const rms = (this.#levels[k] = frameRms(this.#frame));
      this.#loudest = Math.max(this.#loudest, rms);
      if (rms >= Math.max(MIN_RMS, this.#loudest * LOUD_GATE)) this.#candidates[k] = candidatesOf(this.#frame, this.sampleRate);
    }
  }

  finish(): PitchFrame[] {
    const { sampleRate } = this, band = this.#sound.all;
    if (band.length === 0) return [];
    const clean = removeMainsHum(band, sampleRate);
    // Com zumbido, o som mudou inteiro e o que foi adiantado não vale.
    if (clean !== band) { this.#levels = []; this.#candidates = []; }
    const count = Math.floor(band.length / sampleRate / HOP_SEC) + 1;
    for (let k = this.#levels.length; k < count; k++) { this.#load(clean, k); this.#levels[k] = frameRms(this.#frame); }
    const levels = Float64Array.from(this.#levels);
    const loud = quantile(levels, 0.98);
    const background = quantile(levels, 0.05);
    const noVoice = loud < MIN_VOICE_RMS || (loud < SOFT_VOICE_RMS && loud < background * SOFT_VOICE_CONTRAST);
    const quietest = noVoice ? Infinity : Math.max(MIN_RMS, loud * LOUD_GATE);
    const candidates = Array.from(levels, (rms, k) => {
      if (rms < quietest) return [];
      const ready = this.#candidates[k];
      if (ready) return ready;
      this.#load(clean, k);
      return candidatesOf(this.#frame, sampleRate);
    });
    const chosen = choosePath(candidates);
    const unpitched = quantile(levels.filter((_, k) => candidates[k]!.length > 0 && (chosen[k]?.clarity ?? 0) < NOISE_CLARITY), 0.25);
    // O zumbido tem altura e não conta como ruído acima; o volume dos instantes mais quietos o inclui.
    const noise = Math.max(unpitched, background);
    const gate = Math.max(quietest, Math.min(noise * NOISE_MARGIN, loud * NOISE_GATE_LIMIT));
    const voiced = linkVoiced(Array.from(levels, (rms, k) => (rms >= gate ? (chosen[k]?.clarity ?? 0) : 0)));
    return Array.from(levels, (rms, k) => {
      const pick = chosen[k];
      return { timeSec: k * HOP_SEC, hz: pick && voiced[k] ? pick.hz : null, clarity: pick?.clarity ?? 0, rms };
    });
  }

  /** Primeira amostra do quadro k, que fica centrado no instante dele. */
  #startOf(k: number): number { return Math.round(k * HOP_SEC * this.sampleRate) - LIVE_FRAME_SIZE / 2; }
  #load(sound: Float32Array, k: number): void {
    const start = this.#startOf(k);
    for (let i = 0; i < LIVE_FRAME_SIZE; i++) this.#frame[i] = sound[start + i] ?? 0;
  }
}

/** Trechos com clareza razoável que contêm pelo menos um quadro bem claro. */
function linkVoiced(clarity: number[]): boolean[] {
  const voiced = clarity.map((c) => c >= MIN_CLARITY);
  for (let k = 1; k < voiced.length; k++) voiced[k] ||= voiced[k - 1]! && clarity[k]! >= LINKED_CLARITY;
  for (let k = voiced.length - 2; k >= 0; k--) voiced[k] ||= voiced[k + 1]! && clarity[k]! >= LINKED_CLARITY;
  return voiced;
}

/** Escolhe um período por quadro, de modo que a curva inteira custe o mínimo (Viterbi). */
function choosePath(frames: Candidate[][]): (Candidate | undefined)[] {
  const chosen = new Array<Candidate | undefined>(frames.length).fill(undefined);
  const back: number[][] = [];
  const voiced: number[] = [];
  let costs: number[] = [];
  frames.forEach((candidates, k) => {
    if (!candidates.some((c) => c.clarity >= LINKED_CLARITY)) {
      chosen[k] = candidates.reduce<Candidate | undefined>((a, b) => (a && a.clarity >= b.clarity ? a : b), undefined);
      return;
    }
    const last = voiced.at(-1);
    const previous = last !== undefined && (k - last) * HOP_SEC <= FORGET_SEC ? frames[last]! : undefined;
    const cheapest = costs.length > 0 ? costs.indexOf(Math.min(...costs)) : 0;
    const from: number[] = [];
    costs = candidates.map((candidate, c) => {
      let best = cheapest, total = costs[cheapest] ?? 0;
      if (previous) {
        total = Infinity;
        previous.forEach((p, i) => {
          const cost = costs[i]! + JUMP_COST * Math.abs(hzToMidi(candidate.hz) - hzToMidi(p.hz));
          if (cost < total) { total = cost; best = i; }
        });
      }
      from[c] = best;
      return total + candidate.cost;
    });
    back.push(from);
    voiced.push(k);
  });
  let pick = costs.length > 0 ? costs.indexOf(Math.min(...costs)) : 0;
  for (let i = voiced.length - 1; i >= 0; i--) {
    chosen[voiced[i]!] = frames[voiced[i]!]![pick];
    pick = back[i]![pick]!;
  }
  return chosen;
}

export function livePitch(input: Float32Array, sampleRate: number): Omit<PitchFrame, "timeSec"> {
  const frame = new Float32Array(LIVE_FRAME_SIZE);
  frame.set(finiteSamples(input.subarray(Math.max(0, input.length - LIVE_FRAME_SIZE))));
  let mean = 0;
  for (let i = 0; i < frame.length; i++) mean += frame[i]! / frame.length;
  for (let i = 0; i < frame.length; i++) frame[i] = frame[i]! - mean;
  const rms = frameRms(frame);
  if (rms < MIN_RMS || !(sampleRate > 0)) return { hz: null, clarity: 0, rms };
  const [pick] = candidatesOf(biquad(frame, sampleRate, "low", LOWPASS_HZ), sampleRate).sort((a, b) => a.cost - b.cost);
  const clarity = pick?.clarity ?? 0;
  return { hz: pick && clarity >= MIN_CLARITY ? pick.hz : null, clarity, rms };
}
