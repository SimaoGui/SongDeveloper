import { hzToMidi, midiToHz } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { detectNotes } from "../src/index.ts";
import { addNoise, matchNotes, phrase, sing } from "./voice.ts";

const RATES = [44100, 48000];
/** Com graus conjuntos, repetidas, salto de oitava e volta. */
const MELODY = [0, 2, 4, 5, 7, 7, 4, 0, 0, 12, 11, 9, 7, 7, 2, 0];
const at = (base: number): number[] => MELODY.map((step) => base + step);

describe("detectNotes: voz sintética", () => {
  it.each(RATES)("acerta melodias de grave a agudo, com repetidas e salto de oitava, a %i Hz", (sampleRate) => {
    for (const base of [40, 48, 57, 64, 69]) {
      for (const syllable of ["da", "la", "ta"] as const) {
        const sung = phrase(at(base), 0.25, syllable);
        const score = matchNotes(detectNotes(sing(sung, { sampleRate, snrDb: 30, seed: base })), sung);
        expect(score.recall, `${syllable} em ${base}`).toBeGreaterThanOrEqual(0.93);
        expect(score.precision, `${syllable} em ${base}`).toBeGreaterThanOrEqual(0.93);
      }
    }
  });

  it.each([20, 10])("continua acertando com ruído de fundo a %i dB da voz", (snrDb) => {
    for (const base of [45, 62]) {
      const sung = phrase(at(base), 0.3, "da");
      const score = matchNotes(detectNotes(sing(sung, { snrDb })), sung);
      expect(score.recall).toBeGreaterThanOrEqual(0.93);
      expect(score.precision).toBeGreaterThanOrEqual(0.93);
    }
  });

  it("mantém semicolcheias a 120 BPM (125 ms)", () => {
    for (const base of [48, 60, 67]) {
      const sung = phrase(at(base), 0.125, "da");
      const score = matchNotes(detectNotes(sing(sung)), sung);
      expect(score.recall, `base ${base}`).toBeGreaterThanOrEqual(0.87);
      expect(score.precision, `base ${base}`).toBeGreaterThanOrEqual(0.93);
    }
  });

  it.each(["da", "la", "ta", "sa"] as const)("separa a mesma nota repetida com \"%s\"", (syllable) => {
    expect(detectNotes(sing(phrase([57, 57, 57, 57, 57, 57], 0.3, syllable)))).toHaveLength(6);
  });

  it.each([0.5, 1])("não quebra uma nota longa com vibrato de %f semitom", (vibratoSemitones) => {
    for (const midi of [47, 59, 70]) {
      const notes = detectNotes(sing([{ midi, startSec: 0.2, durationSec: 2 }], { vibratoSemitones }));
      expect(notes, `nota ${midi}`).toHaveLength(1);
      expect(Math.abs(notes[0]!.midi - midi)).toBeLessThan(0.15);
      expect(notes[0]!.durationSec).toBeGreaterThan(1.85);
    }
  });

  it("não transforma a chegada de baixo nem a passagem ligada em notas", () => {
    const scooped = detectNotes(sing([{ midi: 60, startSec: 0.2, durationSec: 0.8 }], { scoopSemitones: 2.5, scoopSec: 0.09 }));
    expect(scooped).toHaveLength(1);
    expect(Math.abs(scooped[0]!.midi - 60)).toBeLessThan(0.15);
    const sung = phrase([55, 62, 57, 64], 0.5, "a");
    expect(matchNotes(detectNotes(sing(sung, { glideSec: 0.12 })), sung)).toMatchObject({ recall: 1, precision: 1 });
  });

  it("não erra a oitava quando o segundo harmônico é mais forte que a fundamental", () => {
    const sung = phrase([45, 48, 52, 50, 47, 45], 0.35, "da");
    expect(matchNotes(detectNotes(sing(sung, { secondHarmonicDb: 12 })), sung).recall).toBe(1);
  });

  it("mantém um salto de oitava cantado de verdade", () => {
    expect(detectNotes(sing(phrase([48, 60, 48], 0.4, "a"))).map((n) => Math.round(n.midi))).toEqual([48, 60, 48]);
  });

  it("devolve a desafinação real, com hz e midi combinando", () => {
    const [note] = detectNotes(sing([{ midi: 57.35, startSec: 0.2, durationSec: 0.6 }]));
    expect(Math.abs(note!.midi - 57.35)).toBeLessThan(0.05);
    expect(note!.hz).toBeCloseTo(midiToHz(note!.midi), 6);
    expect(Math.abs(hzToMidi(note!.hz) - 57.35)).toBeLessThan(0.05);
  });

  it("mede início, duração, volume relativo e confiança", () => {
    const [soft, loud] = detectNotes(sing([
      { midi: 60, startSec: 0.3, durationSec: 0.4, level: 0.3 },
      { midi: 64, startSec: 1, durationSec: 0.4, level: 1 },
    ]));
    expect(Math.abs(soft!.startSec - 0.3)).toBeLessThan(0.025);
    expect(Math.abs(loud!.startSec - 1)).toBeLessThan(0.025);
    expect(Math.abs(loud!.durationSec - 0.4)).toBeLessThan(0.05);
    expect(loud!.level).toBeGreaterThan(0.85);
    expect(soft!.level / loud!.level).toBeGreaterThan(0.2);
    expect(soft!.level / loud!.level).toBeLessThan(0.4);
    for (const note of [soft!, loud!]) {
      expect(note.level).toBeLessThanOrEqual(1);
      expect(note.confidence).toBeGreaterThan(0.8);
      expect(note.confidence).toBeLessThanOrEqual(1);
    }
  });
});

describe("detectNotes: o que não é nota", () => {
  it("devolve zero notas em silêncio, ruído e sopro", () => {
    expect(detectNotes({ samples: new Float32Array(0), sampleRate: 48000 })).toEqual([]);
    expect(detectNotes({ samples: new Float32Array(96000), sampleRate: 48000 })).toEqual([]);
    for (const seed of [1, 2, 3]) {
      for (const rms of [0.002, 0.05, 0.3]) {
        const samples = new Float32Array(144000);
        addNoise(samples, rms, seed);
        expect(detectNotes({ samples, sampleRate: 48000 }), `ruído ${rms}`).toEqual([]);
      }
      const breath = new Float32Array(96000);
      addNoise(breath, 0.08, seed);
      for (let i = 0; i < breath.length; i++) breath[i] = breath[i]! * Math.sin((Math.PI * i) / breath.length) ** 2;
      expect(detectNotes({ samples: breath, sampleRate: 48000 }), "sopro").toEqual([]);
    }
  });

  it("descarta sons com altura curtos demais para serem notas", () => {
    expect(detectNotes(sing([{ midi: 60, startSec: 0.3, durationSec: 0.04 }, { midi: 60, startSec: 0.8, durationSec: 0.4 }]))).toHaveLength(1);
  });
});

it("processa 10 s de canto a 48 kHz em menos de 1 s", () => {
  const voice = sing(phrase(at(50), 0.25, "da")).samples.subarray(0, 200_000);
  const samples = new Float32Array(480_000);
  samples.set(voice);
  samples.set(voice, 220_000);
  const started = performance.now();
  expect(detectNotes({ samples, sampleRate: 48000 }).length).toBeGreaterThan(25);
  expect(performance.now() - started).toBeLessThan(1000);
});
