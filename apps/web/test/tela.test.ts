import { emptySong } from "@songdev/core";
import { SAMPLES } from "@songdev/phase0";
import { describe, expect, it } from "vitest";
import { isGuided, nextMissing, referenceSong, syllableSteps, totalBeats } from "../src/gravacoes/script.ts";
import { clickDelay } from "../src/mic/clicks.ts";
import { receive, useStudio } from "../src/state/studio.ts";
import { nearestNote } from "../src/studio/note-place.ts";
import { stageRange } from "../src/studio/stage-canvas.ts";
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

describe("palco", () => {
  it("abre espaço para uma voz grave sem perder a música", () => {
    const { low, high } = stageRange({ ...emptySong(), parts: [part("piano", { notes: [note("C5", 0)] })] }, [{ beat: 0, pass: 0, midi: 43.2, level: 1 }], null);
    expect(low).toBeLessThanOrEqual(41);
    expect(high).toBeGreaterThanOrEqual(74);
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
