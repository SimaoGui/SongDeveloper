import { hzToMidi } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { LIVE_FRAME_SIZE, livePitch, trackPitch } from "../src/index.ts";
import { addNoise, sing } from "./voice.ts";

const RATES = [44100, 48000];
const cents = (hz: number, midi: number): number => Math.abs(hzToMidi(hz) - midi) * 100;

function noise(seconds: number, rms: number, sampleRate = 48000) {
  const samples = new Float32Array(seconds * sampleRate);
  if (rms > 0) addNoise(samples, rms, 3);
  return { samples, sampleRate };
}
const tone = (hz: number, amplitude: number, length: number, sampleRate = 48000): Float32Array =>
  Float32Array.from({ length }, (_, i) => amplitude * Math.sin((2 * Math.PI * hz * i) / sampleRate));

describe("trackPitch", () => {
  it.each(RATES)("mede a altura do grave ao agudo com erro mediano abaixo de 10 cents a %i Hz", (sampleRate) => {
    for (const midi of [38, 45, 52, 60, 67, 74, 81]) {
      const frames = trackPitch(sing([{ midi, startSec: 0.2, durationSec: 0.8 }], { sampleRate, snrDb: 25 }));
      const inside = frames.filter((f) => f.timeSec > 0.27 && f.timeSec < 0.93);
      const errors = inside.flatMap((f) => (f.hz === null ? [] : [cents(f.hz, midi)])).sort((a, b) => a - b);
      expect(errors.length / inside.length, `nota ${midi}`).toBeGreaterThan(0.98);
      expect(errors[errors.length >> 1], `nota ${midi}`).toBeLessThan(10);
      expect(errors.at(-1), `nota ${midi}`).toBeLessThan(100);
    }
  });

  it("anda em passos de 10 ms e cobre a gravação inteira", () => {
    const frames = trackPitch(noise(1, 0.01));
    expect(frames).toHaveLength(101);
    expect(frames[37]!.timeSec).toBeCloseTo(0.37, 6);
  });

  it("não vê altura em silêncio, ruído nem zumbido muito baixo", () => {
    expect(trackPitch(noise(1, 0)).every((f) => f.hz === null)).toBe(true);
    expect(trackPitch(noise(3, 0.05)).filter((f) => f.hz !== null)).toHaveLength(0);
    expect(trackPitch({ samples: tone(120, 0.003, 48000), sampleRate: 48000 }).every((f) => f.hz === null)).toBe(true);
  });

  it("não vê altura em assobio acima da faixa, em vez de inventar uma nota grave", () => {
    for (const hz of [1120, 1400, 1900, 2800]) {
      const samples = tone(hz, 0.1, 48000);
      addNoise(samples, 0.001, 4);
      expect(trackPitch({ samples, sampleRate: 48000 }).filter((f) => f.hz !== null), `assobio de ${hz} Hz`).toHaveLength(0);
      expect(livePitch(samples.slice(20000, 20000 + LIVE_FRAME_SIZE), 48000).hz, `ao vivo, ${hz} Hz`).toBeNull();
    }
    expect(trackPitch({ samples: tone(1000, 0.1, 48000), sampleRate: 48000 }).filter((f) => f.hz !== null && Math.abs(f.hz - 1000) < 5).length).toBeGreaterThan(90);
  });

  it("segue notas fracas em gravação sem pausa", () => {
    const frames = trackPitch(sing([
      { midi: 60, startSec: 0, durationSec: 1, level: 0.12 },
      { midi: 72, startSec: 1, durationSec: 1, level: 1 },
    ], { tailSec: 0, snrDb: 50 }));
    const soft = frames.filter((f) => f.timeSec > 0.1 && f.timeSec < 0.9);
    expect(soft.filter((f) => f.hz !== null && cents(f.hz, 60) < 50).length / soft.length).toBeGreaterThan(0.95);
  });

  it("aceita gravação vazia, curta e com amostras inválidas", () => {
    expect(trackPitch({ samples: new Float32Array(0), sampleRate: 48000 })).toEqual([]);
    expect(trackPitch({ samples: new Float32Array(10), sampleRate: 48000 })).toHaveLength(1);
    const rec = sing([{ midi: 57, startSec: 0.1, durationSec: 0.6 }]);
    rec.samples[2000] = NaN;
    expect(trackPitch(rec).filter((f) => f.hz !== null && cents(f.hz, 57) < 50).length).toBeGreaterThan(50);
  });
});

describe("livePitch", () => {
  it.each(RATES)("mede um quadro isolado a %i Hz", (sampleRate) => {
    for (const midi of [43, 57, 69, 79]) {
      const { samples } = sing([{ midi, startSec: 0, durationSec: 0.5 }], { sampleRate });
      const from = Math.round(0.2 * sampleRate);
      const live = livePitch(samples.slice(from, from + LIVE_FRAME_SIZE), sampleRate);
      expect(live.hz, `nota ${midi}`).not.toBeNull();
      expect(cents(live.hz!, midi), `nota ${midi}`).toBeLessThan(15);
      expect(live.clarity).toBeGreaterThan(0.9);
      expect(live.rms).toBeGreaterThan(0);
    }
  });

  it("não inventa altura em silêncio nem em ruído", () => {
    expect(livePitch(new Float32Array(LIVE_FRAME_SIZE), 48000)).toEqual({ hz: null, clarity: 0, rms: 0 });
    expect(livePitch(noise(1, 0.05).samples.slice(0, LIVE_FRAME_SIZE), 48000).hz).toBeNull();
  });
});
