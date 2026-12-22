import { beatsToSeconds, midiToHz, type Key } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { readingToLoop } from "../src/align.ts";
import { fragmentChances } from "../src/melody/fragments.ts";
import { understandMelody, type Reading } from "../src/melody/understand.ts";
import type { DetectedNote } from "../src/types.ts";

/** Altura, início e duração em batidas. Melodias de domínio público. */
type Score = readonly (readonly [midi: number, beat: number, beats: number])[];
const line = (notes: readonly (readonly [number, number])[]): Score => {
  let beat = 0;
  return notes.map(([midi, beats]) => { const note = [midi, beat, beats] as const; beat += beats; return note; });
};
const JOY = line([[64, 1], [64, 1], [65, 1], [67, 1], [67, 1], [65, 1], [64, 1], [62, 1], [60, 1], [60, 1], [62, 1], [64, 1], [64, 1.5], [62, 0.5], [62, 2]]);
const JACQUES = line([[60, 1], [62, 1], [64, 1], [60, 1], [60, 1], [62, 1], [64, 1], [60, 1], [64, 1], [65, 1], [67, 2], [64, 1], [65, 1], [67, 2]]);
const TWINKLE = line([[60, 1], [60, 1], [67, 1], [67, 1], [69, 1], [69, 1], [67, 2], [65, 1], [65, 1], [64, 1], [64, 1], [62, 1], [62, 1], [60, 2]]);
const C_MAJOR: Key = { tonic: "C", mode: "major" };

interface Singer { bpm: number; tempo?: number; pitchError?: number; timeError?: number; offset?: number; seed?: number }
function sing(score: Score, { bpm, tempo = bpm, pitchError = 0, timeError = 0, offset = 0, seed = 1 }: Singer): DetectedNote[] {
  let state = seed;
  const random = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
  const wobble = (size: number) => 2 * size * (random() + random() + random() - 1.5);
  for (let i = 0; i < 8; i++) random();
  return score.map(([midi, beat, beats]) => {
    const pitch = midi + offset + wobble(pitchError);
    return { midi: pitch, hz: midiToHz(pitch), startSec: Math.max(0, beatsToSeconds(beat, tempo) + wobble(timeError)), durationSec: beatsToSeconds(beats, tempo) * 0.85, confidence: 0.9, level: 0.6 };
  });
}
const pitches = (reading: Reading) => reading.map((note) => note.midi);
const beats = (reading: Reading) => reading.map((note) => note.step / 4);
const share = (got: readonly number[], wanted: readonly number[]) => got.filter((value, i) => value === wanted[i]).length / wanted.length;

describe("melodia que a pessoa quis cantar", () => {
  it("canto certo sai igual, com certeza e sem mexer no tempo", () => {
    for (const score of [JOY, JACQUES, TWINKLE]) {
      const [best] = understandMelody(sing(score, { bpm: 110 }), { bpm: 110, startBeat: 0, fromStart: true });
      expect(pitches(best!)).toEqual(score.map(([midi]) => midi));
      expect(beats(best!)).toEqual(score.map(([, beat]) => beat));
      expect(best!.every((note) => note.sure > 0.6)).toBe(true);
    }
  });

  it("recupera a melodia de quem erra quase meio tom e um quarto de colcheia em cada nota", () => {
    let pitch = 0, time = 0, rounded = 0, runs = 0;
    for (const score of [JOY, JACQUES, TWINKLE]) for (let seed = 1; seed <= 8; seed++) {
      const heard = sing(score, { bpm: 110, pitchError: 0.45, timeError: 0.07, seed });
      const [best] = understandMelody(heard, { bpm: 110, startBeat: 0, fromStart: true, key: C_MAJOR });
      pitch += share(pitches(best!), score.map(([midi]) => midi));
      time += share(beats(best!), score.map(([, beat]) => beat));
      rounded += share(heard.map((note) => Math.round(note.midi)), score.map(([midi]) => midi));
      runs++;
    }
    expect(pitch / runs).toBeGreaterThan(0.85);
    expect(time / runs).toBeGreaterThan(0.93);
    expect(pitch - rounded).toBeGreaterThan(0.1 * runs);
  });

  it("acompanha quem canta mais devagar que os cliques", () => {
    const [best] = understandMelody(sing(JOY, { bpm: 110, tempo: 102, timeError: 0.02 }), { bpm: 110, startBeat: 0, fromStart: true });
    expect(beats(best!)).toEqual(JOY.map(([, beat]) => beat));
  });

  it("com o tom da música, leva para ele quem cantou tudo fora da afinação", () => {
    const heard = sing(TWINKLE, { bpm: 100, offset: 0.55 });
    expect(pitches(understandMelody(heard, { bpm: 100, startBeat: 0, fromStart: true, key: C_MAJOR })[0]!)).toEqual(TWINKLE.map(([midi]) => midi));
  });

  it("sem tom, fica na transposição mais perto da voz, mesmo com a primeira nota errada", () => {
    const heard = sing(JOY, { bpm: 100 });
    heard[0] = { ...heard[0]!, midi: 63.2 };
    expect(pitches(understandMelody(heard, { bpm: 100, startBeat: 0, fromStart: true })[0]!)).toEqual(JOY.map(([midi]) => midi));
  });

  it("o escorregão até a nota não vira outra nota", () => {
    const heard = sing(JACQUES, { bpm: 110 }), target = heard[4]!;
    const slide: DetectedNote = { ...target, midi: target.midi - 1.6, durationSec: 0.06, confidence: 0.4 };
    heard.splice(4, 1, slide, { ...target, startSec: target.startSec + 0.06, durationSec: target.durationSec - 0.06 });
    expect(fragmentChances(heard)[4]).toBeGreaterThan(0.5);
    const [best] = understandMelody(heard, { bpm: 110, startBeat: 0, fromStart: true });
    expect(best!.map((note) => note.source)).not.toContain(4);
    expect(pitches(best!)).toEqual(JACQUES.map(([midi]) => midi));
  });

  it("devolve leituras diferentes e outras alturas para trocar", () => {
    const readings = understandMelody(sing(JOY, { bpm: 110, pitchError: 0.6, timeError: 0.06, seed: 3 }), { bpm: 110, startBeat: 0, fromStart: true });
    expect(readings).toHaveLength(3);
    expect(new Set(readings.map((reading) => JSON.stringify(reading.map(({ midi, step }) => [midi, step])))).size).toBe(3);
    for (const note of readings[0]!) { expect(note.others).not.toContain(note.midi); expect(note.sure).toBeGreaterThan(0); expect(note.sure).toBeLessThanOrEqual(1); }
  });

  it("nada cai antes do tempo 0, e com o loop tocando a posição do loop conta", () => {
    const early = sing(TWINKLE, { bpm: 120 }).map((note) => ({ ...note, startSec: note.startSec + 0.05 }));
    expect(understandMelody(early, { bpm: 120, startBeat: -0.3, fromStart: true })[0]![0]!.step).toBe(0);
    expect(understandMelody(early, { bpm: 120, startBeat: 7.9 })[0]![0]!.step).toBe(32);
  });

  it("silêncio, uma nota e valores estranhos não quebram", () => {
    expect(understandMelody([], { bpm: 100, startBeat: 0 })).toEqual([]);
    expect(understandMelody(sing([[60, 0, 1]], { bpm: 100 }), { bpm: 100, startBeat: 0 })[0]).toMatchObject([{ midi: 60, step: 0 }]);
    const together = sing(JOY, { bpm: 100 }).map((note) => ({ ...note, startSec: 1 }));
    expect(understandMelody(together, { bpm: 100, startBeat: 0 }).flat().every((note) => Number.isFinite(note.step) && Number.isFinite(note.midi))).toBe(true);
  });
});

describe("leitura no loop", () => {
  const heard = sing([[60, 0, 1], [62, 1, 1], [64, 2, 1]], { bpm: 120 });
  const reading: Reading = [[60, 14], [62, 18], [64, 22]].map(([midi, step], source) => ({ source, midi: midi!, step: step!, late: 0.4, length: 4, sure: 1, others: [] }));
  const place = (options: Partial<Parameters<typeof readingToLoop>[2]>) => readingToLoop(reading, heard, { loopBeats: 4, strength: 1, ...options }).map((note) => [note.pitch, note.startBeat, note.beats]);
  it("dobra para dentro do loop e corta a nota que passaria do fim", () => {
    expect(place({})).toEqual([["D4", 0.5, 1], ["E4", 1.5, 1], ["C4", 3.5, 0.5]]);
    expect(place({ fromFirst: true })).toEqual([["C4", 0, 1], ["D4", 1, 1], ["E4", 2, 1]]);
  });
  it("solto mantém o atraso da pessoa, firme põe na grade", () => {
    expect(place({ strength: 0 }).map(([, start]) => start)).toEqual([0.6, 1.6, 3.6]);
  });
});
