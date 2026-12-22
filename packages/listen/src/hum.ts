import { notch, PowerSpectrum, quantile, rmsEnvelope } from "./dsp.ts";

/** Redes elétricas do mundo; o zumbido aparece nelas e nos seus múltiplos. */
const MAINS_HZ = [50, 60] as const;
const MAINS_TOLERANCE_HZ = 1.5;
const FFT_SIZE = 8192;
const HOP_SEC = 0.05;
/** Só procura nos instantes mais quietos, e só se eles estiverem 12 dB abaixo do trecho forte: senão pode ser canto. */
const QUIET_SHARE = 0.1;
const QUIET_RATIO = 0.25;
const MIN_WINDOWS = 3;
/** Uma linha com esta parte da energia do silêncio é zumbido; no ruído ela se espalha por centenas de linhas. */
const LINE_SHARE = 0.08;
const NOTCH_WIDTH_HZ = 5;

/** Tira o zumbido da rede elétrica, que nas pausas viraria uma nota grave e nas notas puxaria a oitava para baixo. */
export function removeMainsHum(samples: Float32Array, sampleRate: number): Float32Array {
  const hop = HOP_SEC * sampleRate;
  const count = Math.floor((samples.length - FFT_SIZE) / hop) + 1;
  if (count < MIN_WINDOWS) return samples;
  const levels = rmsEnvelope(samples.subarray(FFT_SIZE / 2), hop, FFT_SIZE, count);
  const limit = Math.min(quantile(levels, QUIET_SHARE), quantile(levels, 0.95) * QUIET_RATIO);
  const quiet = Array.from(levels.keys()).filter((k) => levels[k]! > 0 && levels[k]! <= limit);
  if (quiet.length < MIN_WINDOWS) return samples;
  const spectrum = new PowerSpectrum(FFT_SIZE);
  const spectra = quiet.map((k) => spectrum.compute(samples, Math.round(k * hop)).slice());
  // O fim de uma nota aparece em algumas janelas quietas; o zumbido, em todas.
  const steady = spectra[0]!.map((_, bin) => quantile(spectra.map((s) => s[bin]!), 0.25));
  const total = steady.reduce((sum, v) => sum + v, 0);
  let output = samples;
  for (let bin = 1; bin + 1 < steady.length; bin++) {
    const a = steady[bin - 1]!, b = steady[bin]!, c = steady[bin + 1]!;
    if (b < a || b <= c || a + b + c < total * LINE_SHARE) continue;
    const hz = ((bin + hannPeakShift(a, b, c)) * sampleRate) / FFT_SIZE;
    const mains = MAINS_HZ.map((base) => Math.round(hz / base) * base).find((line) => line > 0 && Math.abs(line - hz) <= MAINS_TOLERANCE_HZ);
    if (mains) output = notch(output, sampleRate, hz, NOTCH_WIDTH_HZ);
  }
  return output;
}

/** Posição do pico entre as linhas do espectro, exata para um tom puro com janela de Hann. */
function hannPeakShift(a: number, b: number, c: number): number {
  const side = c > a ? Math.sqrt(c / b) : -Math.sqrt(a / b);
  const ratio = Math.abs(side);
  return Math.sign(side) * ((2 * ratio - 1) / (1 + ratio));
}
