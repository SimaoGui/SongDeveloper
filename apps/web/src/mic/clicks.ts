/**
 * Acha o atraso entre cliques tocados em instantes conhecidos e a chegada deles ao microfone.
 * `expected` está em segundos desde a primeira amostra. Devolve null se os cliques não se destacarem.
 */
export function clickDelay(samples: Float32Array, sampleRate: number, expected: readonly number[], maxDelay = 0.4): number | null {
  const delays: number[] = [];
  for (const time of expected) {
    const from = Math.max(0, Math.round((time - 0.05) * sampleRate));
    const to = Math.min(samples.length, Math.round((time + maxDelay) * sampleRate));
    let peak = 0, sum = 0;
    for (let i = from; i < to; i++) { peak = Math.max(peak, Math.abs(samples[i]!)); sum += samples[i]! ** 2; }
    const floor = Math.sqrt(sum / Math.max(1, to - from));
    if (peak < 0.004 || peak < floor * 4) continue;
    for (let i = from; i < to; i++) if (Math.abs(samples[i]!) > peak * 0.35) { delays.push(i / sampleRate - time); break; }
  }
  if (delays.length < Math.ceil(expected.length * 0.75)) return null;
  const sorted = delays.toSorted((a, b) => a - b);
  const middle = sorted[Math.floor(sorted.length / 2)]!;
  // Cliques de verdade chegam sempre com o mesmo atraso; ruído, não.
  return sorted.filter((d) => Math.abs(d - middle) < 0.012).length >= Math.ceil(expected.length * 0.75) ? middle : null;
}
