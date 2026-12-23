import { midiToHz } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { findLaps, joinLaps } from "../src/melody/laps.ts";
import type { DetectedNote } from "../src/types.ts";
import { random } from "./voice.ts";

const PHRASE = [60, 62, 64, 67, 69, 67, 64, 62], LOOP = 4;
const OTHER = [72, 71, 55, 57, 74, 58, 71, 53];
interface Take { pitches?: readonly number[]; error?: number; late?: number; tuning?: number; tempo?: number; seed?: number }

/** Uma volta a partir de `at`, com a nota errada para um lado qualquer, até `error` semitons. */
function lap(at: number, { pitches = PHRASE, error = 0.6, late = 0, tuning = 0, tempo = 1, seed = 1 }: Take = {}): DetectedNote[] {
  const next = random(seed);
  return pitches.map((pitch, i) => {
    const midi = pitch + tuning + (next() * 2 - 1) * error;
    return { midi, hz: midiToHz(midi), startSec: at + late + i * 0.5 * tempo + (next() - 0.5) * 0.06, durationSec: 0.4, confidence: 0.9, level: 0.5 };
  });
}
const wrong = (notes: readonly DetectedNote[]): number => notes.reduce((sum, note, i) => sum + Math.abs(note.midi - PHRASE[i]!), 0) / notes.length;

describe("frase repetida a cada volta", () => {
  it("duas voltas viram uma frase, mais perto do que a pessoa quis cantar", () => {
    let before = 0, after = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const notes = [...lap(0.2, { seed }), ...lap(0.2 + LOOP, { seed: seed + 100 })];
      const laps = findLaps(notes, LOOP)!;
      expect(laps).toMatchObject({ length: 8, periodSec: LOOP });
      expect(laps.others.map((other) => other.pairs)).toEqual([[8, 9, 10, 11, 12, 13, 14, 15]]);
      const joined = joinLaps(notes, laps);
      expect(joined).toHaveLength(8);
      before += wrong(notes.slice(0, 8));
      after += wrong(joined);
    }
    expect(after).toBeLessThan(before * 0.8);
  });

  it("aceita uma volta mais aguda, atrasada e mais depressa que a outra", () => {
    const notes = [...lap(0, { error: 0.2 }), ...lap(LOOP, { error: 0.2, seed: 2, tuning: 0.8, late: 0.15, tempo: 0.9 })];
    const laps = findLaps(notes, LOOP)!;
    expect(laps.others[0]!.pairs).toEqual([8, 9, 10, 11, 12, 13, 14, 15]);
    expect(laps.others[0]!.offset).toBeCloseTo(0.8, 0);
  });

  it("com três voltas, a nota errada em uma delas não puxa a média", () => {
    const slip = lap(LOOP, { error: 0.1, seed: 2 });
    slip[3] = { ...slip[3]!, midi: 71 };
    const notes = [...lap(0, { error: 0.1 }), ...slip, ...lap(2 * LOOP, { error: 0.1, seed: 3 })];
    const laps = findLaps(notes, LOOP)!;
    expect(laps.others).toHaveLength(2);
    expect(Math.abs(joinLaps(notes, laps)[3]!.midi - 67)).toBeLessThan(0.15);
  });

  it("quem para no meio da segunda volta mantém o resto da primeira", () => {
    const first = lap(0, { error: 0.3 }), notes = [...first, ...lap(LOOP, { error: 0.3, seed: 2 }).slice(0, 5)];
    const laps = findLaps(notes, LOOP)!, joined = joinLaps(notes, laps);
    expect(laps.others[0]!.pairs).toEqual([8, 9, 10, 11, 12, null, null, null]);
    expect(joined).toHaveLength(8);
    // As que só têm uma volta continuam com a distância que tinham entre si.
    expect(joined[7]!.midi - joined[6]!.midi).toBeCloseTo(first[7]!.midi - first[6]!.midi, 5);
  });

  it("uma nota que faltou na segunda volta não desloca as outras", () => {
    const second = lap(LOOP, { error: 0.2, seed: 2 });
    second.splice(3, 1);
    expect(findLaps([...lap(0, { error: 0.2 }), ...second], LOOP)!.others[0]!.pairs).toEqual([8, 9, 10, null, 11, 12, 13, 14]);
  });

  it("uma frase maior que o loop também se repete", () => {
    const long = (at: number, seed: number) => [...lap(at, { error: 0.2, seed }), ...lap(at + LOOP, { pitches: OTHER, error: 0.2, seed: seed + 1 })];
    expect(findLaps([...long(0, 1), ...long(2 * LOOP, 5)], LOOP)).toMatchObject({ length: 16, periodSec: 2 * LOOP });
  });

  it("a continuação da música não é repetição", () => {
    expect(findLaps([...lap(0), ...lap(LOOP, { pitches: OTHER })], LOOP)).toBeNull();
    // A mesma nota no mesmo ritmo, com metade das alturas trocadas.
    expect(findLaps([...lap(0, { error: 0.2 }), ...lap(LOOP, { error: 0.2, pitches: [60, 65, 64, 60, 69, 72, 64, 67] })], LOOP)).toBeNull();
  });

  it("uma volta só, ou poucas notas depois dela, não é repetição", () => {
    expect(findLaps(lap(0), LOOP)).toBeNull();
    expect(findLaps([...lap(0), ...lap(LOOP).slice(0, 2)], LOOP)).toBeNull();
    expect(findLaps([], LOOP)).toBeNull();
    expect(findLaps(lap(0), 0)).toBeNull();
  });

  it("as notas juntas ficam em ordem e uma não entra na outra", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const notes = [...lap(0, { seed, error: 0.3 }), ...lap(LOOP, { seed: seed + 50, error: 0.3, tempo: 1.1 })], joined = joinLaps(notes, findLaps(notes, LOOP)!);
      joined.slice(1).forEach((note, i) => expect(note.startSec).toBeGreaterThanOrEqual(joined[i]!.startSec + joined[i]!.durationSec - 1e-9));
    }
  });
});
