import { emptySong } from "@songdev/core";
import { SAMPLES } from "@songdev/phase0";
import { describe, expect, it } from "vitest";
import { isGuided, nextMissing, referenceSong, syllableSteps, totalBeats } from "../src/gravacoes/script.ts";
import { clickDelay } from "../src/mic/clicks.ts";
import { receive, useStudio } from "../src/state/studio.ts";
import { nearestNote } from "../src/studio/note-place.ts";
import { drumStaff, pitchStaff, rangeOf, voicePath } from "../src/studio/staff.ts";
import { hasKey } from "../src/ui/instruments.ts";
import { readNumber } from "../src/ui/number.ts";
import { note, part } from "./songs.ts";

describe("roteiro das gravações", () => {
  it("toda referência cabe em compassos inteiros e no loop que a toca", () => {
    for (const sample of SAMPLES.filter(isGuided)) {
      const beats = totalBeats(sample);
      expect(beats % 4).toBe(0);
      expect(referenceSong(sample, true).loopBars * 4).toBeGreaterThanOrEqual(beats);
      expect(referenceSong(sample, false).parts).toEqual([]);
    }
  });
  it("retoma na primeira que falta depois da atual, e dá a volta", () => {
    const [a, b, c] = SAMPLES;
    const list = [a!, b!, c!];
    expect(nextMissing(list, new Set(), null)).toBe(a);
    expect(nextMissing(list, new Set([b!.id]), a!.id)).toBe(c);
    expect(nextMissing(list, new Set([c!.id]), b!.id)).toBe(a);
    expect(nextMissing(list, new Set(list.map((s) => s.id)), a!.id)).toBeNull();
  });
  it("as sílabas caem nos seus tempos e o silêncio não vira sílaba", () => {
    expect(syllableSteps("tum – pá – | tum – pá –", 8)).toEqual([{ text: "tum", beat: 0 }, { text: "pá", beat: 2 }, { text: "tum", beat: 4 }, { text: "pá", beat: 6 }]);
  });
});

describe("medida do atraso", () => {
  const clicks = (delays: readonly number[]) => {
    const rate = 48_000, wave = Float32Array.from({ length: rate * 3 }, (_, i) => Math.sin(i * 12.9898) * 0.0005);
    [0.4, 1, 1.6, 2.2].forEach((time, i) => { const at = Math.round((time + delays[i]!) * rate); for (let k = 0; k < 400; k++) wave[at + k]! += 0.3 * Math.exp(-k / 90) * Math.cos(k * 0.2); });
    return clickDelay(wave, rate, [0.4, 1, 1.6, 2.2]);
  };
  it("acha o atraso comum aos cliques", () => { expect(clicks([0.083, 0.083, 0.083, 0.083])).toBeCloseTo(0.083, 3); });
  it("desconfia quando cada clique chega em um momento", () => { expect(clicks([0.02, 0.11, 0.2, 0.3])).toBeNull(); });
  it("silêncio não é medida", () => { expect(clickDelay(new Float32Array(150_000), 48_000, [0.4, 1, 1.6])).toBeNull(); });
});

describe("pauta", () => {
  it("abre espaço para o que precisa caber, com folga dos dois lados", () => {
    expect(rangeOf([60, 64.4], 2, 5)).toEqual({ low: 58, high: 67 });
    const { low, high } = rangeOf([60], 1, 11);
    expect(high - low + 1).toBe(11);
    expect(low).toBeLessThan(60);
    expect(high).toBeGreaterThan(60);
    expect(rangeOf([], 1, 11).high).toBeGreaterThan(rangeOf([], 1, 11).low);
  });
  it("só as notas do tom ganham linha, e a tônica se destaca", () => {
    const { rows, at } = pitchStaff({ low: 57, high: 69 }, { tonic: "A", mode: "minor" });
    expect(rows.map((r) => r.label)).toEqual(["Lá4", "Sol4", "Fá4", "Mi4", "Ré4", "Dó4", "Si3", "Lá3"]);
    expect(rows.filter((r) => r.tonic).map((r) => r.midi)).toEqual([69, 57]);
    expect(at(69)).toBeLessThan(at(57));
  });
  it("com muitas oitavas, sobram só as notas do acorde do tom", () => {
    const { rows } = pitchStaff({ low: 36, high: 84 }, { tonic: "C", mode: "major" });
    expect(new Set(rows.map((r) => r.label.replace(/\d/, "")))).toEqual(new Set(["Dó", "Mi", "Sol"]));
  });
  it("a batida mostra os três sons de sempre e os outros que apareceram", () => {
    expect(drumStaff([]).rows.map((r) => r.label)).toEqual(["Chimbal", "Caixa", "Bumbo"]);
    expect(drumStaff(["clap"]).rows).toHaveLength(4);
  });
  it("a linha da voz quebra entre um pedaço e outro", () => {
    expect(voicePath([[[0, 60], [1, 62]], [[2, 60], [4, 60]]], 4, (midi) => midi)).toBe("M0.0 600.0L250.0 620.0M500.0 600.0L1000.0 600.0");
  });
  it("o tom só vale depois de escolhido ou de haver notas", () => {
    expect(hasKey(emptySong())).toBe(false);
    expect(hasKey({ ...emptySong(), keySet: true })).toBe(true);
    expect(hasKey({ ...emptySong(), parts: [part("piano", { notes: [note("A3", 0)] })] })).toBe(true);
  });
});

describe("campos e cliques", () => {
  it("campo vazio ou sem número não vira o mínimo", () => {
    const bpm = { min: 50, max: 220 };
    expect(["", "  ", "abc", "-"].map((text) => readNumber(text, bpm))).toEqual([null, null, null, null]);
    expect(["128", " 90 ", "99,6", "0", "999"].map((text) => readNumber(text, bpm))).toEqual([128, 90, 100, 50, 220]);
  });
  it("o clique perto vale para a nota mais próxima, e longe não vale", () => {
    const boxes = [{ left: 0, right: 20, top: 40, bottom: 48 }, { left: 30, right: 34, top: 20, bottom: 28 }];
    expect(nearestNote(boxes, 10, 44)).toBe(0);
    expect(nearestNote(boxes, 38, 30)).toBe(1);
    expect(nearestNote(boxes, 120, 44)).toBeNull();
    expect(nearestNote([], 0, 0)).toBeNull();
  });
});

describe("respostas do servidor", () => {
  it("uma resposta atrasada não apaga o que já está na tela", () => {
    const view = (revision: number, bpm: number) => ({ song: { ...emptySong(), bpm }, revision, canUndo: false, canRedo: false });
    receive(view(10, 100));
    receive(view(12, 120));
    receive(view(11, 110));
    expect(useStudio.getState().song.bpm).toBe(120);
    receive(view(12, 121));
    expect(useStudio.getState()).toMatchObject({ revision: 12, song: { bpm: 121 } });
  });
});
