import { describe, expect, it } from "vitest";
import { assemble, Sequence, SlidingWindow } from "../src/mic/blocks.ts";
import { MicError, toMicError } from "../src/mic/errors.ts";
import { LiveCleaner, rawBlock } from "../src/mic/noise.ts";
import { formatHz, noteParts, readPitch } from "../src/mic/pitch-text.ts";
import { passThrough } from "../../../packages/listen/test/rnnoise.ts";

const ramp = (from: number, length: number) => ({ frame: from, samples: Float32Array.from({ length }, (_, i) => from + i) });

describe("gravação", () => {
  it("a primeira amostra é exatamente a pedida", () => {
    const { samples } = assemble([ramp(0, 100), ramp(100, 100), ramp(200, 100)], 150, 260, 48_000);
    expect(samples).toHaveLength(110);
    expect([samples[0], samples[49], samples[50], samples.at(-1)]).toEqual([150, 199, 200, 259]);
  });
  it("um pedaço perdido vira silêncio, sem deslocar o resto", () => {
    const { samples } = assemble([ramp(100, 50), ramp(200, 50)], 90, 250, 48_000);
    expect([samples[9], samples[10], samples[60], samples[109], samples[110]]).toEqual([0, 100, 0, 0, 200]);
  });
  it("aos pedaços sai a mesma gravação, com os buracos no lugar", () => {
    const blocks = [ramp(100, 50), ramp(150, 50), ramp(260, 50), ramp(310, 50)];
    for (const from of [90, 120.4, 155, 205]) {
      const sequence = new Sequence(from);
      expect(blocks.flatMap((block) => [...(sequence.add(block) ?? [])])).toEqual([...assemble(blocks, from, 360, 48_000).samples]);
    }
  });
  it("a janela ao vivo guarda só o mais recente", () => {
    const window = new SlidingWindow(4);
    expect(window.push(Float32Array.of(1, 2))).toBeNull();
    expect([...window.push(Float32Array.of(3, 4, 5))!]).toEqual([2, 3, 4, 5]);
    expect([...window.push(Float32Array.of(6, 7, 8, 9, 10))!]).toEqual([7, 8, 9, 10]);
  });
});

describe("ruído ao vivo", () => {
  const block = (frame: number) => ({ frame, samples: Float32Array.from({ length: 1024 }, (_, i) => (frame + i) / 1e5) });
  it("diz a hora certa do som limpo, mesmo atrasado", () => {
    const cleaner = new LiveCleaner(passThrough(), 48_000);
    let checked = 0;
    for (let frame = 5000; frame < 5000 + 1024 * 12; frame += 1024) {
      const heard = cleaner.push(block(frame));
      if (!heard) continue;
      // Cada amostra vale o próprio número do quadro, então a última diz em que instante o pedaço acaba.
      expect(heard.samples.at(-1)! * 1e5).toBeCloseTo(heard.endSec * 48_000 - 1, 0);
      expect(rawBlock(block(frame), 48_000).endSec - heard.endSec).toBeLessThan(0.025);
      checked++;
    }
    expect(checked).toBeGreaterThan(10);
  });
  it("um pedaço perdido não desloca os seguintes", () => {
    const cleaner = new LiveCleaner(passThrough(), 48_000);
    cleaner.push(block(0));
    cleaner.push(block(1024));
    const heard = [cleaner.push(block(50_000)), cleaner.push(block(51_024))].findLast((h) => h !== null)!;
    expect(heard.samples.at(-1)! * 1e5).toBeCloseTo(heard.endSec * 48_000 - 1, 0);
    expect(heard.endSec).toBeGreaterThan(50_000 / 48_000);
  });
});

describe("altura", () => {
  it("diz a nota entendida e, quando ela não é a que saiu, as duas", () => {
    expect(readPitch(220)).toMatchObject({ pitch: "A3", phrase: "Afinada" });
    expect(readPitch(226)).toMatchObject({ pitch: "A3", phrase: "Um pouco aguda, tudo bem" });
    expect(readPitch(214)).toMatchObject({ pitch: "A3", phrase: "Um pouco grave, tudo bem" });
    expect(readPitch(277.18, { tonic: "A", mode: "minor" }).phrase).toMatch(/^Saiu Dó♯, entendi (Dó|Ré)$/);
    expect(noteParts("F#4")).toEqual(["Fá♯", "4"]);
    expect(noteParts("G3")).toEqual(["Sol", "3"]);
    expect(formatHz(219.44)).toBe("219,4");
  });
});

describe("erros do microfone", () => {
  it.each([["NotAllowedError", "denied"], ["NotFoundError", "missing"], ["NotReadableError", "busy"], ["Outro", "unknown"]] as const)("%s vira uma mensagem clara", (name, problem) => {
    const error = toMicError(Object.assign(new Error("x"), { name }));
    expect(error).toBeInstanceOf(MicError);
    expect(error.problem).toBe(problem);
    expect(error.message).toContain("escrever");
  });
});
