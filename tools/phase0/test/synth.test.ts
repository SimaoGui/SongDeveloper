import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beatsToSeconds } from "@songdev/core";
import { afterAll, describe, expect, it } from "vitest";
import { REAL_SAMPLES, SYNTHETIC_MARKER } from "../src/env.ts";
import { evaluate, readOptions } from "../src/evaluate.ts";
import { samplesOf } from "../src/recordings.ts";
import { renderReport } from "../src/report.ts";
import { synthBeat, synthMelody, writeSynthetic } from "../src/synth.ts";

const root = mkdtempSync(join(tmpdir(), "sintetico-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("áudio sintético", () => {
  it("dá sempre o mesmo som, com a duração do roteiro e sem estourar", () => {
    const melody = samplesOf("melodia")[0]!;
    const a = synthMelody(melody, 0);
    expect(synthMelody(melody, 0).samples).toEqual(a.samples);
    expect(synthMelody(melody, -12).samples).not.toEqual(a.samples);
    expect(a.samples.length / a.sampleRate).toBeGreaterThan(beatsToSeconds(8, melody.bpm));
    for (const { samples } of [a, ...samplesOf("batida").map(synthBeat)]) {
      const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
      expect(peak).toBeGreaterThan(0.1);
      expect(peak).toBeLessThanOrEqual(1);
    }
  });
  it("não escreve por cima de gravações de verdade", () => {
    writeFileSync(join(root, "melodia-01.wav"), "");
    expect(() => writeSynthetic(root)).toThrow(/gravações de verdade/);
    expect(existsSync(join(root, SYNTHETIC_MARKER))).toBe(false);
    expect(() => writeSynthetic(REAL_SAMPLES)).toThrow(/gravações de verdade/);
  });
  it("passa pelo caminho inteiro e sai marcado como sintético", async () => {
    const dir = join(root, "novo");
    expect(writeSynthetic(dir)).toBe(24);
    expect(readdirSync(dir)).toHaveLength(25);
    const input = await evaluate({ ...readOptions(["--samples", dir])!, only: null }, () => {});
    expect(input.synthetic).toBe(true);
    expect(input.melodies!.every((m) => m.result !== null)).toBe(true);
    expect(input.beats!.results.every((b) => b.result !== null && b.result.calibrated !== null)).toBe(true);
    const text = renderReport(input);
    expect(text).toContain("SINTÉTICO");
    expect(text).not.toMatch(/NaN|undefined|Infinity/);
  }, 60_000);
});
