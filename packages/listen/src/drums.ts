import type { DrumId } from "@songdev/core";
import { clamp, finiteSamples, PowerSpectrum } from "./dsp.ts";
import { detectOnsets } from "./onsets.ts";
import type { DetectedHit, DrumProfile, Recording } from "./types.ts";

const FRAME_SIZE = 1024;
const HOP_SEC = 0.005;
const BACKGROUND_FRAMES = 40;
/** O ruído oscila em torno da média; descontar um pouco mais que ela evita sobras. */
const BACKGROUND_WEIGHT = 1.5;
/** Trecho analisado de cada som. */
const HIT_SEC = 0.3;
/** Fim do trecho analisado antes do próximo ataque, para um som não entrar na medida do outro. */
const NEXT_HIT_MARGIN_SEC = 0.01;
/** O resto do som anterior é medido logo antes do ataque, com folga para não pegar o próprio ataque. */
const TAIL_MARGIN_SEC = 0.004;
/** Regras sem perfil, em oitavas acima de 100 Hz: bumbo abaixo de 400 Hz, chimbal acima de 3,2 kHz, caixa no meio. */
export const KICK_MAX_CENTROID = 2;
export const HIHAT_MIN_CENTROID = 5;
/** "ts" cai antes disto; "tsss" passa. */
export const OPEN_HIHAT_MIN_SEC = 0.14;
/** A esta distância do limite, em oitavas, a regra já não tem dúvida. */
const SURE_MARGIN = 1;

const NEIGHBORS = 3;
/** Peso das regras frente aos vizinhos: desempata quando eles discordam e perde quando concordam. */
const RULE_VOTE_SHARE = 0.4;
/** Desvio mínimo usado para normalizar, para uma medida quase constante nas amostras não dominar a distância. */
const MIN_SPREAD = 0.25;
const MAX_EXAMPLES_PER_RECORDING = 16;

/** Limites das faixas de energia, em Hz. */
const BAND_EDGES_HZ = [40, 150, 300, 600, 1200, 2500, 5000, 11000] as const;

/** Medidas de um som. A ordem de toFeatures faz parte do perfil salvo: mudar exige nova versão. */
export interface HitShape {
  /** Energia de cada faixa, em dB em relação ao total. */
  bandsDb: number[];
  /** Centro do espectro do som inteiro, em oitavas acima de 100 Hz. */
  centroid: number;
  /** Centro do espectro no ataque (30 ms) e depois dele, em oitavas acima de 100 Hz. */
  attackCentroid: number;
  bodyCentroid: number;
  /** Milhares de cruzamentos por zero por segundo. */
  crossingsKhz: number;
  /** Tempo até cair 20 dB do pico. */
  decaySec: number;
  peakRms: number;
}

/** Espectro médio do fundo da gravação, para descontar de cada som. */
function backgroundPower({ samples, sampleRate }: Recording, quietSec: number[]): Float64Array {
  const spectrum = new PowerSpectrum(FRAME_SIZE);
  const mean = new Float64Array(FRAME_SIZE / 2 + 1);
  const stride = Math.max(1, Math.floor(quietSec.length / BACKGROUND_FRAMES));
  const used = quietSec.filter((_, i) => i % stride === 0);
  for (const sec of used) {
    const power = spectrum.compute(samples, Math.round(sec * sampleRate) - FRAME_SIZE / 2);
    for (let i = 0; i < mean.length; i++) mean[i] = mean[i]! + power[i]! / used.length;
  }
  return mean;
}

export function measureHit({ samples, sampleRate }: Recording, startSec: number, endSec: number, background: Float64Array): HitShape {
  const spectrum = new PowerSpectrum(FRAME_SIZE);
  const binHz = sampleRate / FRAME_SIZE;
  const start = Math.round(startSec * sampleRate), end = Math.min(samples.length, Math.round(endSec * sampleRate));
  const hop = Math.max(1, Math.round(HOP_SEC * sampleRate));
  const bands = new Float64Array(BAND_EDGES_HZ.length - 1);
  const weighted = [0, 0], totals = [0, 0], levels: number[] = [];
  for (let at = start, k = 0; at < end; at += hop, k++) {
    const power = spectrum.compute(samples, at - FRAME_SIZE / 4);
    const part = k * HOP_SEC < 0.03 ? 0 : 1;
    let frame = 0;
    for (let i = 1, b = 0; i < power.length; i++) {
      const hz = i * binHz;
      while (b < bands.length && hz >= BAND_EDGES_HZ[b + 1]!) b++;
      if (b >= bands.length) break;
      if (hz < BAND_EDGES_HZ[0]) continue;
      const clean = Math.max(0, power[i]! - background[i]! * BACKGROUND_WEIGHT);
      bands[b] = bands[b]! + clean;
      frame += clean;
      weighted[part] = weighted[part]! + clean * Math.log2(hz / 100);
    }
    totals[part] = totals[part]! + frame;
    levels.push(Math.sqrt((frame * 16) / 3));
  }
  let crossings = 0;
  for (let i = start + 1; i < end; i++) if (samples[i - 1]! < 0 !== samples[i]! < 0) crossings++;
  const total = totals[0]! + totals[1]! + 1e-12;
  const peakRms = Math.max(0, ...levels);
  const top = levels.indexOf(peakRms);
  const fallen = levels.findIndex((v, i) => i > top && v < peakRms * 0.1);
  const attackCentroid = weighted[0]! / (totals[0]! + 1e-12);
  return {
    bandsDb: Array.from(bands, (v) => Math.max(-40, 10 * Math.log10(v / total + 1e-9))),
    centroid: (weighted[0]! + weighted[1]!) / total,
    attackCentroid,
    bodyCentroid: totals[1]! > total * 1e-4 ? weighted[1]! / totals[1]! : attackCentroid,
    crossingsKhz: end > start ? (crossings * sampleRate) / (end - start) / 1000 : 0,
    decaySec: (fallen < 0 ? levels.length : fallen) * HOP_SEC,
    peakRms,
  };
}

/** Medidas em escalas parecidas, na ordem gravada no perfil. */
function toFeatures(shape: HitShape): number[] {
  return [
    ...shape.bandsDb.map((db) => db / 10),
    shape.attackCentroid,
    shape.bodyCentroid,
    Math.log2(shape.crossingsKhz + 0.1),
    Math.log2(shape.decaySec + 0.02),
  ].map((v) => Math.round(v * 1000) / 1000);
}

interface Hit { startSec: number; shape: HitShape }

function measureHits({ samples, sampleRate }: Recording): Hit[] {
  const rec = { samples: finiteSamples(samples), sampleRate };
  const { onsets, quietSec } = detectOnsets(rec);
  const background = backgroundPower(rec, quietSec);
  const spectrum = new PowerSpectrum(FRAME_SIZE);
  return onsets.map(({ timeSec }, i) => {
    const previous = onsets[i - 1]?.timeSec ?? -Infinity, next = onsets[i + 1]?.timeSec ?? Infinity;
    let floor = background;
    // Em ritmo rápido o "tum" ainda soa quando entra o "ts", e o grave dele faria o chimbal parecer caixa.
    if (timeSec - previous < HIT_SEC) {
      const tail = spectrum.compute(rec.samples, Math.round((timeSec - TAIL_MARGIN_SEC) * sampleRate) - FRAME_SIZE);
      floor = background.map((power, bin) => power + tail[bin]!);
    }
    return { startSec: timeSec, shape: measureHit(rec, timeSec, Math.min(timeSec + HIT_SEC, next - NEXT_HIT_MARGIN_SEC), floor) };
  });
}

export function detectHits(rec: Recording, profile?: DrumProfile): DetectedHit[] {
  const hits = measureHits(rec);
  const loudest = Math.max(0, ...hits.map((h) => h.shape.peakRms)) || 1;
  const classify = profile ? profileClassifier(profile) : undefined;
  return hits.map(({ startSec, shape }) => ({
    ...(classify ?? classifyByRules)(shape),
    startSec,
    level: clamp(shape.peakRms / loudest, 0, 1),
  }));
}

type Guess = Pick<DetectedHit, "drum" | "confidence">;

/** Só separa bumbo, caixa e chimbal. Palma e tom soam parecidos demais com caixa e bumbo sem amostras da pessoa. */
export function classifyByRules({ centroid, decaySec }: HitShape): Guess {
  const margin = Math.min(Math.abs(centroid - KICK_MAX_CENTROID), Math.abs(centroid - HIHAT_MIN_CENTROID));
  const confidence = 0.5 + 0.45 * Math.min(1, margin / SURE_MARGIN);
  if (centroid < KICK_MAX_CENTROID) return { drum: "kick", confidence };
  if (centroid < HIHAT_MIN_CENTROID) return { drum: "snare", confidence };
  return { drum: decaySec > OPEN_HIHAT_MIN_SEC ? "hihat_open" : "hihat_closed", confidence };
}

/** Vizinhos mais próximos entre as amostras da pessoa. Devolve undefined se o perfil não servir. */
function profileClassifier(profile: DrumProfile): ((shape: HitShape) => Guess) | undefined {
  const size = BAND_EDGES_HZ.length + 3;
  const examples = profile.version === 1
    ? profile.examples.filter((e) => e.features.length === size && e.features.every(Number.isFinite))
    : [];
  if (examples.length === 0) return undefined;
  const spread = Array.from({ length: size }, (_, f) => {
    const mean = examples.reduce((sum, e) => sum + e.features[f]!, 0) / examples.length;
    return Math.max(MIN_SPREAD, Math.sqrt(examples.reduce((sum, e) => sum + (e.features[f]! - mean) ** 2, 0) / examples.length));
  });
  return (shape) => {
    const features = toFeatures(shape);
    const nearest = examples
      .map(({ drum, features: known }) => ({ drum, distance: Math.hypot(...known.map((v, f) => (v - features[f]!) / spread[f]!)) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, NEIGHBORS);
    const votes = new Map<DrumId, number>();
    let total = 0;
    for (const { drum, distance } of nearest) {
      const vote = 1 / (distance + 0.1);
      votes.set(drum, (votes.get(drum) ?? 0) + vote);
      total += vote;
    }
    const rule = classifyByRules(shape);
    if (examples.some((e) => e.drum === rule.drum)) {
      const vote = total * RULE_VOTE_SHARE;
      votes.set(rule.drum, (votes.get(rule.drum) ?? 0) + vote);
      total += vote;
    }
    const [drum, vote] = [...votes].sort((a, b) => b[1] - a[1])[0]!;
    return { drum, confidence: vote / total };
  };
}

export function trainDrumProfile(examples: { drum: DrumId; recording: Recording }[]): DrumProfile {
  return {
    version: 1,
    examples: examples.flatMap(({ drum, recording }) =>
      measureHits(recording)
        // Um estalo entre as repetições não é amostra do som pedido.
        .filter((hit, _, all) => hit.shape.peakRms >= 0.2 * Math.max(...all.map((h) => h.shape.peakRms)))
        .slice(0, MAX_EXAMPLES_PER_RECORDING)
        .map((hit) => ({ drum, features: toFeatures(hit.shape) }))),
  };
}
