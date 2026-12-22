import { describe, expect, it } from "vitest";
import { firstPass } from "../src/mic/analyse.ts";
import { assemble, SlidingWindow } from "../src/mic/blocks.ts";
import { MicError, toMicError } from "../src/mic/errors.ts";
import { formatHz, noteParts, readPitch } from "../src/mic/pitch-text.ts";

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
  it("a janela ao vivo guarda só o mais recente", () => {
    const window = new SlidingWindow(4);
    expect(window.push(Float32Array.of(1, 2))).toBeNull();
    expect([...window.push(Float32Array.of(3, 4, 5))!]).toEqual([2, 3, 4, 5]);
    expect([...window.push(Float32Array.of(6, 7, 8, 9, 10))!]).toEqual([7, 8, 9, 10]);
  });
  it("quem canta mais de uma volta fica com a primeira", () => {
    const events = [0.5, 1, 4, 8.4, 8.5, 9].map((startSec) => ({ startSec }));
    expect(firstPass(events, 120, 16).map((e) => e.startSec)).toEqual([0.5, 1, 4, 8.4]);
  });
});

describe("altura", () => {
  it("mostra nota, Hz e afinação", () => {
    expect(readPitch(220)).toMatchObject({ pitch: "A3", cents: 0, tuning: "afinado" });
    expect(readPitch(226)).toMatchObject({ pitch: "A3", tuning: "agudo" });
    expect(readPitch(214)).toMatchObject({ pitch: "A3", tuning: "grave" });
    expect(noteParts("F#4")).toEqual(["Fá", "♯", "4"]);
    expect(noteParts("G3")).toEqual(["Sol", "", "3"]);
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
