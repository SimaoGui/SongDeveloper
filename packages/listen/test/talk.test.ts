import { describe, expect, it } from "vitest";
import { Ear, findTalk, SURE, type Recording, type Talk } from "../src/index.ts";
import { addNoise, mix, phrase, sing, speak } from "./voice.ts";

const MELODY = [57, 60, 64, 62, 60, 57];
const hear = ({ samples, sampleRate }: Recording): Talk => { const { frames, notes } = new Ear(sampleRate, null).finish(samples); return findTalk(frames, notes); };

describe("fala e canto na mesma gravação", () => {
  it("só canto fica inteiro, com notas longas, curtas, vibrato ou frases repetidas", () => {
    for (const sung of [sing(phrase(MELODY, 0.5, "da")), sing(phrase([...MELODY, ...MELODY], 0.22, "ta")), sing(phrase(MELODY, 0.9, "a"), { vibratoSemitones: 0.6 }), sing([...phrase(MELODY, 0.4, "la"), ...phrase(MELODY, 0.4, "la", 3.6)])]) {
      const heard = hear(sung);
      expect(heard.spoken).toEqual([]);
      expect(heard.sung).toEqual([0, expect.closeTo(sung.samples.length / sung.sampleRate, 1)]);
    }
  });
  it("acha a fala antes do canto, e o corte cai na pausa entre os dois", () => {
    for (const seed of [3, 4, 5]) {
      const heard = hear(mix(speak([[0.2, 3]], seed), sing(phrase(MELODY, 0.5, "da", 3.8))));
      expect(heard.spoken).toHaveLength(1);
      expect(heard.spoken[0]![0]).toBe(0);
      expect(heard.sung![0]).toBeGreaterThan(3.1);
      expect(heard.sung![0]).toBeLessThan(3.82);
      expect(heard.margin).toBeGreaterThan(SURE);
    }
  });
  it("acha a fala depois do canto, e dos dois lados dele", () => {
    const after = hear(mix(sing(phrase(MELODY, 0.5, "da")), speak([[3.8, 3]])));
    expect(after.spoken).toHaveLength(1);
    expect(after.sung![0]).toBe(0);
    expect(after.sung![1]).toBeGreaterThan(3.25);
    expect(after.sung![1]).toBeLessThan(3.82);
    const both = hear(mix(speak([[0.2, 3], [8, 3]]), sing(phrase([...MELODY, 60], 0.5, "da", 3.8))));
    expect(both.spoken).toHaveLength(2);
    expect(both.sung![0]).toBeLessThan(3.82);
    expect(both.sung![1]).toBeGreaterThan(7.25);
  });
  it("só fala não tem canto, e silêncio e ruído não são fala", () => {
    expect(hear(speak([[0.2, 4]]))).toMatchObject({ sung: null, spoken: [[0, expect.any(Number)]] });
    const noise = new Float32Array(48_000 * 3);
    expect(hear({ samples: noise.slice(), sampleRate: 48_000 }).spoken).toEqual([]);
    addNoise(noise, 0.03);
    expect(hear({ samples: noise, sampleRate: 48_000 }).spoken).toEqual([]);
    expect(findTalk([], [])).toEqual({ spoken: [], sung: [0, 0], margin: 0 });
  });
});
