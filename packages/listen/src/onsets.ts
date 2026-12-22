import { median, PowerSpectrum, quantile } from "./dsp.ts";
import type { Recording } from "./types.ts";

export const ONSET_HOP_SEC = 0.005;
const FRAME_SIZE = 1024;
/** Dois ataques mais próximos que isto são o mesmo som ("p" e "á" de "pá"). */
export const MIN_GAP_SEC = 0.075;
/** O ataque precisa passar da mediana ao redor por esta fração do ataque mais forte da gravação. */
export const ONSET_THRESHOLD = 0.11;
const MEDIAN_REACH_SEC = 0.15;
/** Quanto o som precisa subir acima do fundo da gravação. Ruído contínuo varia menos que isto. */
const MIN_RISE_DB = 9;
/** Em "da-da-da" sem pausa o fundo é a própria voz; aí basta subir isto em relação aos 100 ms anteriores. */
const LOCAL_RISE_DB = 10;
const LOCAL_REACH_SEC = 0.1;
/** Sons mais fracos que isto, em relação ao mais forte, são respiração ou vazamento. */
const QUIETEST_HIT_DB = -32;
/** Se nem o som mais forte chega aqui (-62 dBFS), só há o fundo da sala. */
const MIN_RMS = 0.0008;
/** Compara com o espectro de 15 ms antes, para pegar ataques que não cabem em um passo. */
const FLUX_LAG = 3;
const LOW_HZ = 50;
const HIGH_HZ = 11000;
const BANDS = 28;
/** Abaixo disto as faixas têm largura parecida; acima, crescem com a frequência. Dá peso ao chimbal, que é só agudo. */
const LINEAR_BELOW_HZ = 700;

export interface Onset { timeSec: number }

export interface OnsetAnalysis {
  /** Inícios de sons percussivos, em ordem. */
  onsets: Onset[];
  /** Instantes em que só há o fundo da gravação. */
  quietSec: number[];
}

export function detectOnsets({ samples, sampleRate }: Recording): OnsetAnalysis {
  if (samples.length === 0 || !(sampleRate > 0)) return { onsets: [], quietSec: [] };
  const hop = ONSET_HOP_SEC * sampleRate;
  const count = Math.floor(samples.length / hop) + 1;
  const { flux, levels } = spectralFlux(samples, sampleRate, hop, count);
  const loudest = Math.max(...levels);
  const background = quantile(levels, 0.15);
  const quietSec = Array.from(levels.keys()).filter((k) => levels[k]! <= background).map((k) => k * ONSET_HOP_SEC);
  if (loudest < 20 * Math.log10(MIN_RMS)) return { onsets: [], quietSec };

  const reach = Math.round(MEDIAN_REACH_SEC / ONSET_HOP_SEC);
  const strongest = quantile(flux, 1);
  const ahead = Math.round(0.03 / ONSET_HOP_SEC), behind = Math.round(LOCAL_REACH_SEC / ONSET_HOP_SEC);
  const onsets: Onset[] = [];
  for (let k = 0; k < count; k++) {
    const value = flux[k]!;
    if (value <= (flux[k - 1] ?? 0) || value < (flux[k + 1] ?? 0)) continue;
    const around = median(flux.subarray(Math.max(0, k - reach), k + reach + 1));
    if (value - around < strongest * ONSET_THRESHOLD) continue;
    const level = Math.max(...levels.subarray(k, k + ahead));
    const before = Math.min(...levels.subarray(Math.max(0, k - behind), k + 1));
    if (level < loudest + QUIETEST_HIT_DB || level < Math.min(background + MIN_RISE_DB, before + LOCAL_RISE_DB)) continue;
    const timeSec = refineOnset(samples, sampleRate, k * ONSET_HOP_SEC);
    const previous = onsets.at(-1);
    if (!previous || timeSec - previous.timeSec >= MIN_GAP_SEC) onsets.push({ timeSec });
  }
  return { onsets, quietSec };
}

/** Soma do que cresceu em cada faixa de frequência desde alguns quadros antes, e o volume de cada quadro em dB. */
function spectralFlux(samples: Float32Array, sampleRate: number, hop: number, count: number): { flux: Float64Array; levels: Float64Array } {
  const spectrum = new PowerSpectrum(FRAME_SIZE);
  const top = Math.min(HIGH_HZ, sampleRate * 0.45);
  const warp = (hz: number): number => Math.log(1 + hz / LINEAR_BELOW_HZ);
  const edges = Array.from({ length: BANDS + 1 }, (_, b) => {
    const at = warp(LOW_HZ) + ((warp(top) - warp(LOW_HZ)) * b) / BANDS;
    return (LINEAR_BELOW_HZ * (Math.exp(at) - 1) * FRAME_SIZE) / sampleRate;
  });
  const bands = new Float64Array(count * BANDS);
  const levels = new Float64Array(count);
  let peak = 0;
  for (let k = 0; k < count; k++) {
    const power = spectrum.compute(samples, Math.round(k * hop) - FRAME_SIZE / 2);
    let total = 0;
    for (let b = 0; b < BANDS; b++) {
      const from = Math.max(1, Math.floor(edges[b]!)), to = Math.max(from + 1, Math.floor(edges[b + 1]!));
      let sum = 0;
      for (let i = from; i < to; i++) sum += power[i]!;
      total += sum;
      const magnitude = Math.sqrt(sum);
      bands[k * BANDS + b] = magnitude;
      peak = Math.max(peak, magnitude);
    }
    // A janela de Hann reduz a potência a 3/8, e só metade do espectro foi somada.
    levels[k] = 10 * Math.log10((total * 16) / 3 + 1e-12);
  }
  const scale = 100 / (peak || 1);
  for (let i = 0; i < bands.length; i++) bands[i] = Math.log1p(bands[i]! * scale);
  const flux = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    let sum = 0;
    for (let b = 0; b < BANDS; b++) sum += Math.max(0, bands[k * BANDS + b]! - (k >= FLUX_LAG ? bands[(k - FLUX_LAG) * BANDS + b]! : 0));
    flux[k] = sum;
  }
  return { flux, levels };
}

/** Procura, em passos de 1 ms, onde o volume realmente começa a subir perto do pico do fluxo. */
function refineOnset(samples: Float32Array, sampleRate: number, roughSec: number): number {
  const step = Math.max(1, Math.round(sampleRate * 0.001));
  const window = step * 3;
  const from = Math.max(0, Math.round((roughSec - 0.03) * sampleRate));
  const to = Math.min(samples.length, Math.round((roughSec + 0.02) * sampleRate));
  const levels: number[] = [];
  for (let start = from; start < to; start += step) {
    let sum = 0;
    for (let i = start; i < start + window; i++) sum += (samples[i] ?? 0) ** 2;
    levels.push(Math.sqrt(sum / window));
  }
  const top = levels.indexOf(Math.max(...levels));
  if (top < 0) return roughSec;
  const threshold = Math.min(...levels.slice(0, top + 1)) + (levels[top]! - Math.min(...levels.slice(0, top + 1))) * 0.2;
  let i = top;
  while (i > 0 && levels[i - 1]! >= threshold) i--;
  return (from + i * step) / sampleRate;
}
