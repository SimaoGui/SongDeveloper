import { midiToHz } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { centsOff, findLoop, loudness, slopeOf } from "../src/measure.ts";
import { SOURCES, STEP } from "../src/sources.ts";
import { readNote, resample, thin } from "../src/takes.ts";

const RATE = 48_000;
const wave = (seconds: number, f: (t: number) => number) => Float32Array.from({ length: seconds * RATE }, (_, i) => f(i / RATE));
const tone = (hz: number, t: number) => Math.sin(2 * Math.PI * hz * t) + 0.5 * Math.sin(4 * Math.PI * hz * t);

describe("medidas das gravações", () => {
  it.each([-32, 0, 7.5, 25])("acha um desvio de %d centésimos", (cents) => {
    const hz = midiToHz(57) * 2 ** (cents / 1200);
    expect(centsOff([wave(3, (t) => tone(hz, t))], RATE, 57, 0)).toBeCloseTo(cents, 0);
  });
  it("com vibrato largo e desigual, a nota é o meio dele", () => {
    // A voz passa mais tempo e canta mais forte em cima: o pico do espectro fica lá, 40 centésimos acima do meio.
    let phase = 0;
    const sung = wave(1.6, (t) => { const swing = Math.sin(2 * Math.PI * 5.5 * t); phase += (2 * Math.PI * midiToHz(69) * 2 ** ((swing * 40) / 1200)) / RATE; return Math.sin(phase) * (1 + 0.15 * swing); });
    expect(Math.abs(centsOff([sung], RATE, 69, 0))).toBeLessThan(8);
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
  it("nota curta também ganha repetição, só que menor", () => {
    const found = findLoop([wave(1.4, (t) => tone(220, t))], RATE)!;
    expect(found.loop![1] - found.loop![0]).toBeGreaterThan(0.45);
    expect(found.likeness).toBeGreaterThan(0.99);
  });
});

describe("escolha das gravações", () => {
  it("lê a nota do jeito que cada coleção escreve", () => {
    expect(["C4", "A#3", "bb1", "Eb2", "A-1", "061"].map(readNote)).toEqual([60, 58, 34, 39, 9, 61]);
  });
  it("deixa uma nota a cada três semitons, sem abrir buraco onde já são poucas", () => {
    const at = (...midis: number[]) => thin(midis.map((midi) => ({ midi }))).map(({ midi }) => midi);
    expect(at(...Array.from({ length: 13 }, (_, i) => 48 + i))).toEqual([48, 51, 54, 57, 60]);
    expect(at(60, 64, 69, 72)).toEqual([60, 64, 69, 72]);
    expect(at(60, 61, 65)).toEqual([60, 61, 65]);
  });
  it("leva a gravação a outra nota sem mudar o volume nem criar apito", () => {
    const up = resample(wave(1, (t) => Math.sin(2 * Math.PI * 440 * t)), 2 ** (3 / 12));
    expect(up.length).toBeCloseTo(RATE / 2 ** (3 / 12), -1);
    expect(centsOff([up], RATE, 72, 2000)).toBeCloseTo(0, 0);
    expect(Math.max(...up.subarray(1000, 30_000))).toBeCloseTo(1, 1);
    // Acima da metade da taxa o som tem de sumir, e não voltar mais grave.
    const lost = resample(wave(1, (t) => Math.sin(2 * Math.PI * 22_500 * t)), 2 ** (5 / 12));
    expect(Math.max(...lost.subarray(1000, 30_000))).toBeLessThan(0.02);
  });
  it("cada região do FluidR3 cabe em passos inteiros", () => {
    for (const [id, { from, to, asIs }] of Object.entries(SOURCES)) if (asIs) expect((to - from) % STEP, id).toBe(0);
  });
});
