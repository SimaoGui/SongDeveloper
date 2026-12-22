/** Ferramentas pequenas de síntese em JavaScript puro. Os sons prontos viram AudioBuffer em tones.ts. */

export type Samples = Float32Array<ArrayBuffer>;
export const TAU = 2 * Math.PI;
export const make = (seconds: number, rate: number): Samples => new Float32Array(Math.round(seconds * rate));

/** Ruído repetível: o mesmo som sai igual no navegador, na exportação e nos testes. */
export function noise(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5; state >>>= 0;
    return state / 0x80000000 - 1;
  };
}

export function biquad(kind: "lowpass" | "highpass" | "bandpass", hz: number, q: number, sampleRate: number): (x: number) => number {
  const w = (2 * Math.PI * Math.min(hz, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const [n0, n1, n2] = kind === "lowpass" ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2]
    : kind === "highpass" ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2]
    : [alpha, 0, -alpha];
  const b0 = n0! / a0, b1 = n1! / a0, b2 = n2! / a0, a1 = (-2 * cos) / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

/** Leva o pico para `peak` e apaga o fim, para o buffer não terminar em estalo. */
export function finish(samples: Samples, sampleRate: number, peak = 0.9): Samples {
  let max = 0;
  for (const s of samples) max = Math.max(max, Math.abs(s));
  const gain = max > 0 ? peak / max : 0;
  const fade = Math.min(samples.length, Math.round(sampleRate * 0.03));
  for (let i = 0; i < samples.length; i++) {
    const left = samples.length - i;
    samples[i] = samples[i]! * gain * (left < fade ? left / fade : 1);
  }
  return samples;
}

/** Soma uma sala ao som: quatro ecos que se realimentam e dois passes que os espalham (Schroeder). `seconds` é o tempo até sumir. */
export function reverberate(samples: Samples, sampleRate: number, seconds: number, amount: number): void {
  const wet = new Float32Array(samples.length);
  for (const delay of [0.0253, 0.0291, 0.0337, 0.0389]) {
    const line = new Float32Array(Math.round(delay * sampleRate));
    const feedback = 10 ** ((-3 * delay) / seconds);
    let dull = 0;
    for (let i = 0; i < samples.length; i++) {
      const at = i % line.length, out = line[at]!;
      // As paredes comem os agudos a cada volta.
      dull = out * 0.7 + dull * 0.3;
      line[at] = samples[i]! + dull * feedback;
      wet[i]! += out * 0.35;
    }
  }
  for (const delay of [0.0051, 0.0017]) {
    const line = new Float32Array(Math.round(delay * sampleRate));
    for (let i = 0; i < wet.length; i++) {
      const at = i % line.length, out = line[at]! - 0.6 * wet[i]!;
      line[at] = wet[i]! + 0.6 * out;
      wet[i] = out;
    }
  }
  for (let i = 0; i < samples.length; i++) samples[i]! += wet[i]! * amount;
}
