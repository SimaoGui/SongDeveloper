import { midiToHz } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { centsOff, findLoop, loudness, slopeOf } from "../src/measure.ts";
import { fileOf, SOURCES, STEP } from "../src/sources.ts";

const RATE = 48_000;
const wave = (seconds: number, f: (t: number) => number) => Float32Array.from({ length: seconds * RATE }, (_, i) => f(i / RATE));
const tone = (hz: number, t: number) => Math.sin(2 * Math.PI * hz * t) + 0.5 * Math.sin(4 * Math.PI * hz * t);

describe("medidas das gravações", () => {
  it.each([-32, 0, 7.5, 25])("acha um desvio de %d centésimos", (cents) => {
    const hz = midiToHz(57) * 2 ** (cents / 1200);
    expect(centsOff([wave(3, (t) => tone(hz, t))], RATE, 57, 0)).toBeCloseTo(cents, 0);
  });
  it("o volume dobra com a amplitude e pesa menos no grave profundo", () => {
    const at = (hz: number, gain: number) => loudness([wave(1, (t) => gain * Math.sin(2 * Math.PI * hz * t))], RATE);
    expect(at(1000, 0.4) / at(1000, 0.2)).toBeCloseTo(2, 3);
    expect(at(30, 0.2)).toBeLessThan(at(1000, 0.2) * 0.8);
  });
  it("mede a queda", () => { expect(slopeOf([wave(3, (t) => Math.exp(-1.7 * t) * tone(200, t))], RATE, RATE / 2, RATE * 2.8)).toBeCloseTo(1.7, 1); });
  it("a repetição começa e termina no mesmo ponto da onda", () => {
    // Vibrato de 5,1 por segundo: só pontos afastados por voltas inteiras dele se parecem.
    const found = findLoop([wave(3.1, (t) => Math.sin(2 * Math.PI * 330 * t + 3 * Math.sin(2 * Math.PI * 5.1 * t)))], RATE)!;
    expect(found.likeness).toBeGreaterThan(0.99);
    const turns = (found.loop![1] - found.loop![0]) * 5.1;
    expect(Math.abs(turns - Math.round(turns))).toBeLessThan(0.03);
    expect(found.loop![1] - found.loop![0]).toBeGreaterThan(1);
  });
  it("som que morre antes do fim não se repete", () => { expect(findLoop([wave(3, (t) => Math.exp(-9 * t) * tone(300, t))], RATE)).toBeNull(); });
  it("cada região cabe em passos inteiros e o nome do arquivo segue os bemóis da coleção", () => {
    expect(fileOf("violin", 58)).toBe("FluidR3_GM/violin-mp3/Bb3.mp3");
    for (const [id, { from, to }] of Object.entries(SOURCES)) expect((to - from) % STEP, id).toBe(0);
  });
});
