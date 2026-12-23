import { describe, expect, it } from "vitest";
import { CLEAN_RATE, Ear, onlySung, type DetectedNote, type Listened, type Recording, type Rnnoise } from "../src/index.ts";
import { passThrough, rnnoiseFromDisk } from "./rnnoise.ts";
import { addNoise, matchNotes, phrase, sing } from "./voice.ts";

const rnnoise = await rnnoiseFromDisk();
const listen = (filter: Rnnoise | null, { samples, sampleRate }: Recording, piece = Infinity): Listened => {
  const ear = new Ear(sampleRate, filter);
  let at = 0;
  for (; at + piece < samples.length; at += piece) ear.push(samples.subarray(at, at + piece));
  return ear.finish(samples.subarray(at));
};
const level = ({ samples, sampleRate }: Recording, from: number, to: number): number => {
  const part = samples.subarray(Math.round(from * sampleRate), Math.round(to * sampleRate));
  return 10 * Math.log10(part.reduce((sum, v) => sum + v * v, 0) / part.length + 1e-12);
};
const tone = (hz: number, sampleRate: number, seconds: number): Recording => ({
  samples: Float32Array.from({ length: Math.round(sampleRate * seconds) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / sampleRate)), sampleRate,
});

describe("taxa e tempo", () => {
  it.each([16_000, 44_100, 48_000, 96_000])("a %i Hz, cada instante continua no lugar", (sampleRate) => {
    const { recording, voice } = listen(passThrough(), tone(440, sampleRate, 1));
    expect(recording.sampleRate).toBe(CLEAN_RATE);
    expect(recording.samples).toHaveLength(CLEAN_RATE);
    expect(voice).toHaveLength(100);
    const expected = tone(440, CLEAN_RATE, 1).samples;
    // Nas bordas o som começa e acaba de repente, e não há o que comparar.
    const worst = recording.samples.subarray(960, -960).reduce((max, v, i) => Math.max(max, Math.abs(v - expected[i + 960]!)), 0);
    expect(worst).toBeLessThan(0.005);
  });
  it("o que não cabe em 48 kHz some, em vez de virar um som grave", () => {
    const { recording } = listen(passThrough(), tone(35_000, 96_000, 0.5));
    expect(level(recording, 0.1, 0.4)).toBeLessThan(-50);
  });
  it("gravação vazia ou com amostra inválida não quebra", () => {
    expect(listen(rnnoise, { samples: new Float32Array(0), sampleRate: 48_000 }).recording.samples).toHaveLength(0);
    expect(listen(rnnoise, { samples: new Float32Array(9600).fill(NaN), sampleRate: 48_000 }).recording.samples.every(Number.isFinite)).toBe(true);
  });
});

describe("ruído", () => {
  const MELODY = [57, 59, 60, 64, 62, 60, 59, 57];
  it.each([44_100, 48_000])("a %i Hz, o ruído some das pausas e as notas ficam", (sampleRate) => {
    const sung = phrase(MELODY, 0.35, "da");
    const noisy = sing(sung, { sampleRate, snrDb: 10, tailSec: 1.5 });
    const { recording, notes } = listen(rnnoise, noisy);
    const end = sung.at(-1)!.startSec + sung.at(-1)!.durationSec;
    expect(level(noisy, end + 0.6, end + 1.4) - level(recording, end + 0.6, end + 1.4)).toBeGreaterThan(10);
    const score = matchNotes(notes, sung);
    expect(score.recall).toBeGreaterThanOrEqual(0.85);
    expect(score.precision).toBeGreaterThanOrEqual(0.85);
  });
  it("só ruído não vira nota", () => {
    for (const seed of [1, 2, 3]) {
      const samples = new Float32Array(48_000 * 4);
      addNoise(samples, 0.03, seed);
      expect(listen(rnnoise, { samples, sampleRate: 48_000 }).notes).toEqual([]);
    }
  });
});

describe("ouvir enquanto a pessoa canta", () => {
  const sung = sing(phrase([57, 60, 64, 62], 0.4, "da"), { sampleRate: 44_100, snrDb: 15, tailSec: 0.4 });
  it.each([1024, 7001])("em pedaços de %i amostras, as notas são as mesmas de ouvir tudo no fim", (piece) => {
    for (const filter of [rnnoise, null]) {
      const whole = listen(filter, sung), pieces = listen(filter, sung, piece);
      expect(whole.notes.length).toBeGreaterThanOrEqual(4);
      expect(pieces.recording.samples).toHaveLength(whole.recording.samples.length);
      expect(pieces.recording.samples.every((v, i) => Math.abs(v - whole.recording.samples[i]!) < 1e-6)).toBe(true);
      expect(pieces.frames).toHaveLength(whole.frames.length);
      expect(pieces.notes.map((n) => [n.startSec, n.durationSec])).toEqual(whole.notes.map((n) => [n.startSec, n.durationSec]));
      pieces.notes.forEach((n, i) => expect(n.midi).toBeCloseTo(whole.notes[i]!.midi, 3));
    }
  });
  it("com zumbido da tomada, o que foi adiantado é refeito sem ele", () => {
    const hum = tone(60, 44_100, sung.samples.length / 44_100).samples;
    const noisy = { samples: sung.samples.map((v, i) => v + 0.03 * hum[i]!), sampleRate: 44_100 };
    expect(listen(null, noisy, 1024).notes).toEqual(listen(null, noisy).notes);
  });
});

describe("só o que foi cantado", () => {
  const note = (startSec: number, durationSec: number, confidence: number): DetectedNote => ({ midi: 60, hz: 261.6, startSec, durationSec, confidence, level: 0.5 });
  const voice = Float32Array.from({ length: 300 }, (_, i) => (i < 200 ? 0.98 : 0.05));
  it("tira a nota curta e incerta fora da voz, e deixa as outras", () => {
    const notes = [note(0.1, 0.4, 0.97), note(0.8, 0.3, 0.9), note(2.4, 0.08, 0.6)];
    expect(onlySung(notes, voice)).toEqual(notes.slice(0, 2));
  });
  it("sem nenhuma nota que seja claramente voz, ninguém cantou", () => {
    expect(onlySung([note(2.1, 0.1, 0.8), note(2.5, 0.15, 0.82)], voice)).toEqual([]);
    expect(onlySung([], voice)).toEqual([]);
  });
});
