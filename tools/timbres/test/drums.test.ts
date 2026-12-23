import { DRUMS } from "@songdev/core";
import { LAYERS, TAKES } from "@songdev/web/kits";
import { describe, expect, it } from "vitest";
import { DRUM_SOURCES, limit } from "../src/drums.ts";

const RATE = 48_000;
const peak = (x: Float32Array) => x.reduce((max, v) => Math.max(max, Math.abs(v)), 0);

describe("baterias", () => {
  it("toda peça tem gravações diferentes em cada camada", () => {
    for (const drums of Object.values(DRUM_SOURCES)) for (const drum of DRUMS) {
      const { hits } = drums[drum];
      expect(hits).toHaveLength(LAYERS.length);
      for (const takes of hits) expect(new Set(takes).size).toBe(TAKES);
    }
  });
  it("abaixa o ataque até o teto e deixa o corpo como veio, igual nos dois lados", () => {
    // Um estalo de 2 ms em cima de um tom que decai.
    const hit = (side: number) => Float32Array.from({ length: RATE / 2 }, (_, i) => { const t = i / RATE; return side * (0.3 * Math.sin(2 * Math.PI * 180 * t) * Math.exp(-6 * t) + (t > 0.004 && t < 0.006 ? 0.7 * Math.sin(2 * Math.PI * 2000 * t) : 0)); });
    const before = [hit(1), hit(0.5)], after = limit(before, 0.4);
    expect(peak(before[0]!)).toBeGreaterThan(0.9);
    expect(peak(after[0]!)).toBeLessThanOrEqual(0.4 * 1.001);
    after[0]!.forEach((v, i) => { if (Math.abs(before[0]![i]!) > 1e-3) expect(after[1]![i]! / v).toBeCloseTo(0.5, 5); });
    const late = RATE * 0.3;
    expect(after[0]![late]).toBeCloseTo(before[0]![late]!, 4);
  });
  it("som abaixo do teto passa sem mudar", () => {
    const x = Float32Array.from({ length: 4800 }, (_, i) => 0.2 * Math.sin(i / 10));
    expect(limit([x], 0.4)[0]).toEqual(x);
  });
});
