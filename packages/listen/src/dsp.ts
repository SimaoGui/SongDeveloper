/** Ferramentas de sinal usadas pelos detectores. */

export const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
export const toDb = (rms: number): number => 20 * Math.log10(rms + 1e-9);

/** Valor na posição q (0 a 1) da lista ordenada. Devolve 0 para lista vazia. */
export function quantile(values: ArrayLike<number>, q: number): number {
  if (values.length === 0) return 0;
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.round(clamp(q, 0, 1) * (sorted.length - 1))] ?? 0;
}
export const median = (values: ArrayLike<number>): number => quantile(values, 0.5);

/** Uma amostra inválida contamina todas as somas seguintes; aqui ela vira silêncio. */
export function finiteSamples(samples: Float32Array): Float32Array {
  return samples.every(Number.isFinite) ? samples : samples.map((v) => (Number.isFinite(v) ? v : 0));
}

/** Filtro de segunda ordem. Aceita o som aos pedaços: o resultado é o mesmo de filtrar tudo de uma vez. */
export class Filter {
  readonly #b: readonly [number, number, number];
  readonly #a: readonly [number, number];
  #x1 = 0; #x2 = 0; #y1 = 0; #y2 = 0;

  constructor(b: readonly [number, number, number], a: readonly [number, number, number]) {
    this.#b = [b[0] / a[0], b[1] / a[0], b[2] / a[0]];
    this.#a = [a[1] / a[0], a[2] / a[0]];
  }

  /** Butterworth: deixa passar o que está acima ("high") ou abaixo ("low") do corte. */
  static pass(type: "low" | "high", sampleRate: number, cutoffHz: number): Filter {
    const w = (2 * Math.PI * Math.min(cutoffHz, sampleRate * 0.45)) / sampleRate;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / Math.SQRT2;
    const edge = (type === "low" ? 1 - cos : 1 + cos) / 2;
    return new Filter([edge, type === "low" ? 2 * edge : -2 * edge, edge], [1 + alpha, -2 * cos, 1 - alpha]);
  }

  run(input: Float32Array): Float32Array {
    const [b0, b1, b2] = this.#b, [a1, a2] = this.#a;
    const output = new Float32Array(input.length);
    let x1 = this.#x1, x2 = this.#x2, y1 = this.#y1, y2 = this.#y2;
    for (let i = 0; i < input.length; i++) {
      const x = input[i]!;
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x;
      y2 = y1; y1 = y;
      output[i] = y;
    }
    this.#x1 = x1; this.#x2 = x2; this.#y1 = y1; this.#y2 = y2;
    return output;
  }
}

export const biquad = (input: Float32Array, sampleRate: number, type: "low" | "high", cutoffHz: number): Float32Array => Filter.pass(type, sampleRate, cutoffHz).run(input);

/** Tira uma faixa estreita em torno de hz e deixa o resto passar. */
export function notch(input: Float32Array, sampleRate: number, hz: number, widthHz: number): Float32Array {
  const cos = Math.cos((2 * Math.PI * hz) / sampleRate);
  const alpha = Math.tan((Math.PI * widthHz) / sampleRate);
  return new Filter([1, -2 * cos, 1], [1 + alpha, -2 * cos, 1 - alpha]).run(input);
}

/** Números que ainda estão chegando, guardados em sequência. */
export class Growing {
  #data = new Float32Array(1 << 16);
  #length = 0;
  push(added: Float32Array): void {
    if (this.#length + added.length > this.#data.length) {
      const larger = new Float32Array(Math.max(this.#data.length * 2, this.#length + added.length));
      larger.set(this.#data.subarray(0, this.#length));
      this.#data = larger;
    }
    this.#data.set(added, this.#length);
    this.#length += added.length;
  }
  get length(): number { return this.#length; }
  /** O que chegou até agora. Vale até o próximo `push`. */
  get all(): Float32Array { return this.#data.subarray(0, this.#length); }
}

/** RMS em janelas centradas em k * hop (em amostras; hop pode ser fracionário). */
export function rmsEnvelope(samples: Float32Array, hop: number, windowSize: number, count: number): Float64Array {
  const sums = new Float64Array(samples.length + 1);
  for (let i = 0; i < samples.length; i++) sums[i + 1] = sums[i]! + samples[i]! * samples[i]!;
  const envelope = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    const center = Math.round(k * hop);
    const from = clamp(center - (windowSize >> 1), 0, samples.length);
    const to = clamp(center + (windowSize >> 1), 0, samples.length);
    envelope[k] = Math.sqrt(Math.max(0, sums[to]! - sums[from]!) / windowSize);
  }
  return envelope;
}

/** FFT radix-2 de tamanho fixo, com janela de Hann, que devolve o espectro de potência. */
export class PowerSpectrum {
  readonly size: number;
  readonly power: Float64Array;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private readonly window: Float64Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly reversed: Uint32Array;

  constructor(size: number) {
    this.size = size;
    this.power = new Float64Array(size / 2 + 1);
    this.re = new Float64Array(size);
    this.im = new Float64Array(size);
    this.window = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
    this.cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
    this.sin = Float64Array.from({ length: size / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / size));
    this.reversed = new Uint32Array(size);
    const bits = Math.log2(size);
    for (let i = 0; i < size; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.reversed[i] = r;
    }
  }

  /** Quadro que começa em start; o que cai fora da gravação conta como silêncio. */
  compute(samples: Float32Array, start: number): Float64Array {
    const { size, re, im, cos, sin, power } = this;
    for (let i = 0; i < size; i++) {
      re[this.reversed[i]!] = (samples[start + i] ?? 0) * this.window[i]!;
    }
    im.fill(0);
    for (let half = 1; half < size; half *= 2) {
      const stride = size / (half * 2);
      for (let base = 0; base < size; base += half * 2) {
        for (let k = 0; k < half; k++) {
          const a = base + k, b = a + half;
          const c = cos[k * stride]!, s = sin[k * stride]!;
          const tr = re[b]! * c - im[b]! * s;
          const ti = re[b]! * s + im[b]! * c;
          re[b] = re[a]! - tr; im[b] = im[a]! - ti;
          re[a] = re[a]! + tr; im[a] = im[a]! + ti;
        }
      }
    }
    for (let i = 0; i <= size / 2; i++) power[i] = (re[i]! * re[i]! + im[i]! * im[i]!) / (size * size);
    return power;
  }
}
