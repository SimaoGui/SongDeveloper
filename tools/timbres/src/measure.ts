import { midiToHz } from "@songdev/core";
import { LOOP_FADE, type Channels, type Recording } from "@songdev/web/pack";

/** FFT de base 2, no lugar. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  const turn = Float64Array.from({ length: n / 2 }, (_, k) => Math.cos((-2 * Math.PI * k) / n));
  const lean = Float64Array.from({ length: n / 2 }, (_, k) => Math.sin((-2 * Math.PI * k) / n));
  for (let size = 2; size <= n; size <<= 1) {
    const half = size / 2, step = n / size;
    for (let from = 0; from < n; from += size) {
      for (let k = 0; k < half; k++) {
        const c = turn[k * step]!, s = lean[k * step]!, i = from + k, j = i + half;
        const x = re[j]! * c - im[j]! * s, y = re[j]! * s + im[j]! * c;
        re[j] = re[i]! - x; im[j] = im[i]! - y;
        re[i]! += x; im[i]! += y;
      }
    }
  }
}

const SPECTRUM = 1 << 18;
/** Energia por faixa de frequência de um trecho longo, somada nos canais. */
function spectrum(channels: Channels, from: number, length: number): Float64Array {
  const out = new Float64Array(SPECTRUM / 2);
  for (const x of channels) {
    const re = new Float64Array(SPECTRUM), im = new Float64Array(SPECTRUM);
    for (let i = 0; i < length; i++) re[i] = (x[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / length));
    fft(re, im);
    for (let k = 0; k < out.length; k++) out[k]! += re[k]! ** 2 + im[k]! ** 2;
  }
  return out;
}

const REACH = 60;
/** Abaixo desta parte do pico só há ruído, que puxaria a média para o centro. */
const FLOOR = 0.01;
/**
 * Desvio da afinação em centésimos: o centro da energia perto da nota e das duas primeiras harmônicas.
 * Com vibrato a energia se junta nos dois extremos, e só o centro dela é a nota que se ouve.
 */
export function centsOff(channels: Channels, rate: number, midi: number, from: number): number {
  const length = Math.min(channels[0]!.length - from, SPECTRUM);
  const power = spectrum(channels, from, length);
  let sum = 0, total = 0;
  for (const harmonic of [1, 2, 3]) {
    const hz = midiToHz(midi) * harmonic;
    const bin = (cents: number) => (hz * 2 ** (cents / 1200) * SPECTRUM) / rate;
    const near = power.subarray(Math.ceil(bin(-REACH)), Math.floor(bin(REACH)) + 1);
    const floor = near.reduce((top, p) => Math.max(top, p), 0) * FLOOR;
    near.forEach((p, i) => {
      if (p <= floor) return;
      const weight = p / harmonic;
      sum += 1200 * Math.log2(((Math.ceil(bin(-REACH)) + i) * rate) / SPECTRUM / hz) * weight; total += weight;
    });
  }
  return total > 0 ? sum / total : 0;
}

/** Filtro K da norma BS.1770, que aproxima o volume percebido. Coeficientes para 48 kHz. */
function weighted(x: Float32Array): Float64Array {
  const out = Float64Array.from(x);
  for (const [b0, b1, b2, a1, a2] of [
    [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
    [1, -2, 1, -1.99004745483398, 0.99007225036621],
  ] as const) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < out.length; i++) {
      const now = out[i]!, y = b0 * now + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = now; y2 = y1; y1 = y; out[i] = y;
    }
  }
  return out;
}
const LOUDNESS_WINDOW = 0.25;
/** Maior volume percebido em um quarto de segundo, dentro do primeiro segundo. */
export function loudness(channels: Channels, rate: number): number {
  const size = Math.round(rate * LOUDNESS_WINDOW), hop = Math.round(size / 5);
  const heard = channels.map(weighted);
  let top = 0;
  for (let at = 0; at + size <= Math.min(channels[0]!.length, rate); at += hop) {
    let sum = 0;
    for (const x of heard) for (let i = at; i < at + size; i++) sum += x[i]! ** 2;
    top = Math.max(top, sum / size);
  }
  // Um canal só sai igual nas duas caixas.
  return Math.sqrt(channels.length === 1 ? top * 2 : top);
}

const level = (channels: Channels, from: number, to: number): number => {
  let sum = 0;
  for (const x of channels) for (let i = from; i < to; i++) sum += x[i]! ** 2;
  return Math.sqrt(sum / Math.max(1, to - from));
};

/** Inclinação do volume em nepers por segundo, pela reta que melhor passa pelo trecho. Positiva quando o som cai. */
export function slopeOf(channels: Channels, rate: number, from: number, to: number): number {
  const size = Math.round(rate * 0.05);
  const points: [number, number][] = [];
  for (let at = from; at + size <= to; at += size) points.push([(at + size / 2) / rate, Math.log(level(channels, at, at + size) + 1e-9)]);
  const mean = (pick: 0 | 1) => points.reduce((sum, p) => sum + p[pick], 0) / points.length;
  const t = mean(0), l = mean(1);
  return -points.reduce((sum, [x, y]) => sum + (x - t) * (y - l), 0) / points.reduce((sum, [x]) => sum + (x - t) ** 2, 0);
}

const SHORTEST_LOOP = 1;
const EARLIEST_LOOP = 0.6;
/** Pontos finais que se experimentam, contados do fim do arquivo. Muito perto dele o som pode já estar apagando. */
const ENDS = Array.from({ length: 20 }, (_, i) => 0.06 + 0.05 * i);
const SILENT = 10 ** (-45 / 20);

/**
 * Procura dois pontos em que a onda se repete, para uma nota longa continuar soando.
 * `channels` já começa no ataque. Som que morre antes do fim do arquivo não precisa de repetição.
 */
export function findLoop(channels: Channels, rate: number): (Pick<Recording, "loop" | "slope"> & { likeness: number }) | null {
  const n = channels[0]!.length;
  const top = level(channels, 0, Math.round(rate * 0.3));
  if (level(channels, n - Math.round(rate * 0.3), n - Math.round(rate * 0.1)) < top * SILENT) return null;
  const size = Math.round(LOOP_FADE * rate);
  // Há notas gravadas com menos de dois segundos: nelas o trecho começa antes e é menor.
  const first = Math.round(Math.min(EARLIEST_LOOP * rate, n * 0.3)), shortest = Math.min(SHORTEST_LOOP * rate, n * 0.35);
  const compare = matcher(channels, size);
  let best = { start: 0, end: 0, likeness: -1, score: -1 };
  for (const left of ENDS) {
    const end = n - Math.round(left * rate);
    if (end - shortest < first) break;
    const likeness = compare(end - size);
    for (let start = first; start <= end - shortest; start++) {
      const found = likeness[start - size]!;
      // Entre pontos quase tão bons, a repetição mais longa cansa menos.
      const score = found + 0.02 * ((end - start) / rate);
      if (score > best.score) best = { start, end, likeness: found, score };
    }
  }
  const slope = slopeOf(channels, rate, best.start - size, best.end);
  return { loop: [best.start / rate, best.end / rate], slope, likeness: best.likeness };
}

/** Semelhança, de -1 a 1, entre o trecho que começa em `at` e cada outro começo possível. */
function matcher(channels: Channels, size: number): (at: number) => Float64Array {
  const n = channels[0]!.length;
  const N = 2 ** Math.ceil(Math.log2(n + size));
  const energy = new Float64Array(n + 1);
  const spectra = channels.map((x) => {
    const re = new Float64Array(N), im = new Float64Array(N);
    re.set(x);
    fft(re, im);
    let running = 0;
    for (let i = 0; i < n; i++) { running += x[i]! ** 2; energy[i + 1]! += running; }
    return { x, re, im };
  });
  return (at) => {
    const sum = new Float64Array(N), other = new Float64Array(N);
    for (const { x, re, im } of spectra) {
      const kre = new Float64Array(N), kim = new Float64Array(N);
      kre.set(x.subarray(at, at + size));
      fft(kre, kim);
      for (let k = 0; k < N; k++) { sum[k]! += re[k]! * kre[k]! + im[k]! * kim[k]!; other[k]! += im[k]! * kre[k]! - re[k]! * kim[k]!; }
    }
    // Trocar as partes real e imaginária transforma a FFT na inversa.
    fft(other, sum);
    const own = energy[at + size]! - energy[at]!;
    return Float64Array.from({ length: n - size }, (_, i) => sum[i]! / N / Math.sqrt(own * (energy[i + size]! - energy[i]!) + 1e-20));
  };
}
