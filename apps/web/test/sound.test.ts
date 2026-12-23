import { DRUMS, emptySong, midiToHz } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { ceilingCurve, darknessToHz, echoSeconds } from "../src/audio/effects.ts";
import { KITS, type KitId } from "../src/audio/kits.ts";
import { TONES, type ToneId } from "../src/audio/tones.ts";
import { attachSong, encodePcm16, songInside, toBase64 } from "../src/audio/wav.ts";
import { part } from "./songs.ts";

const RATE = 48_000;

/** Altura por autocorrelação perto da frequência esperada. */
function measuredHz(samples: Float32Array, expected: number): number {
  const from = Math.round(RATE * 0.15), size = Math.round(RATE * 0.25);
  const score = (lag: number) => { let sum = 0; for (let i = from; i < from + size; i++) sum += samples[i]! * samples[i + lag]!; return sum; };
  const center = RATE / expected;
  let best = 0, bestScore = -Infinity;
  for (let lag = Math.floor(center * 0.9); lag <= Math.ceil(center * 1.1); lag++) { const s = score(lag); if (s > bestScore) { best = lag; bestScore = s; } }
  const [a, b, c] = [score(best - 1), bestScore, score(best + 1)];
  return RATE / (best + (a - c) / (2 * (a - 2 * b + c)));
}

describe("sons calculados", () => {
  it.each(Object.keys(TONES) as ToneId[])("%s sai afinado e sem estourar", (id) => {
    for (const midi of [36, 48, 57, 69]) {
      const samples = TONES[id](midi, RATE);
      expect(samples.every(Number.isFinite)).toBe(true);
      expect(samples.reduce((m, x) => Math.max(m, Math.abs(x)), 0)).toBeLessThanOrEqual(0.95);
      const cents = 1200 * Math.log2(measuredHz(samples, midiToHz(midi)) / midiToHz(midi));
      expect(Math.abs(cents), `${id} ${midi}: ${cents.toFixed(1)} cents`).toBeLessThan(9);
      expect(Math.abs(samples.at(-1)!)).toBeLessThan(0.001);
    }
  });

  it.each(Object.keys(KITS) as KitId[])("%s soa inteira e termina em silêncio", (kit) => {
    for (const drum of DRUMS) {
      const samples = KITS[kit][drum](RATE);
      expect(samples.every(Number.isFinite), drum).toBe(true);
      expect(samples.reduce((m, x) => Math.max(m, Math.abs(x)), 0), drum).toBeGreaterThan(0.7);
      expect(Math.abs(samples.at(-1)!), drum).toBeLessThan(0.001);
    }
  });
});

describe("mesa", () => {
  it("o teto nunca passa de 0,97 e não mexe no som baixo", () => {
    const curve = ceilingCurve();
    expect(Math.max(...curve)).toBeLessThanOrEqual(0.97);
    expect(curve[Math.round((0.5 + 1) / 2 * (curve.length - 1))]).toBeCloseTo(0.5, 3);
  });
  it("escurecer fecha o filtro e o eco segue o andamento", () => {
    expect(darknessToHz(0)).toBe(18_000);
    expect(darknessToHz(1)).toBeCloseTo(300);
    expect(darknessToHz(0.5)).toBeLessThan(darknessToHz(0.4));
    expect(darknessToHz(0.3)).toBeLessThan(1500);
    expect(echoSeconds(120)).toBe(0.375);
  });
});

describe("WAV", () => {
  it("grava estéreo de 16 bits", () => {
    const bytes = encodePcm16([Float32Array.of(0, 1, 2), Float32Array.of(0, -1, 0.5)], 44_100);
    const view = new DataView(bytes.buffer);
    expect(String.fromCharCode(...bytes.subarray(0, 4), ...bytes.subarray(8, 16))).toBe("RIFFWAVEfmt ");
    expect([view.getUint16(22, true), view.getUint32(24, true), view.getUint32(40, true)]).toEqual([2, 44_100, 12]);
    expect([0, 1, 2, 3, 4, 5].map((i) => view.getInt16(44 + i * 2, true))).toEqual([0, 0, 32767, -32767, 32767, 16384]);
  });
  it("leva a música junto, sem mexer no som", async () => {
    const wav = encodePcm16([Float32Array.of(0, 0.5, 1)], 44_100);
    const song = { ...emptySong(), bpm: 97, parts: [{ ...part("strings"), name: "coração" }] };
    const bytes = attachSong(wav, song);
    expect(await songInside(new Blob([bytes]))).toEqual(song);
    // O tamanho do arquivo cobre o trecho novo, que começa e termina em posição par.
    expect(new DataView(bytes.buffer).getUint32(4, true)).toBe(bytes.length - 8);
    expect(bytes.length % 2).toBe(0);
    expect(bytes.subarray(8, 44 + 6)).toEqual(wav.subarray(8));
  });
  it("separa o que não é WAV, o que só tem som e o que veio cortado", async () => {
    const wav = encodePcm16([Float32Array.of(0, 0.5)], 44_100);
    expect(await songInside(new Blob(["um texto qualquer, bem comprido"]))).toBeNull();
    expect(await songInside(new Blob([]))).toBeNull();
    expect(await songInside(new Blob([wav]))).toBeUndefined();
    expect(await songInside(new Blob([attachSong(wav, emptySong()).slice(0, -9)]))).toBeUndefined();
  });
  it("converte arquivos grandes para base64", () => {
    const bytes = Uint8Array.from({ length: 100_000 }, (_, i) => i % 251);
    expect(Buffer.from(toBase64(bytes), "base64").equals(Buffer.from(bytes))).toBe(true);
  });
});
