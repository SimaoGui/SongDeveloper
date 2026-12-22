import { describe, expect, it } from "vitest";
import { decodeWav, encodeWav } from "../src/index.ts";
import { random } from "./voice.ts";

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
const u16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
const u32 = (v: number): number[] => [...u16(v & 0xffff), ...u16(v >>> 16)];
const chunk = (id: string, body: number[], size = body.length): number[] => [...ascii(id), ...u32(size), ...body, ...(body.length % 2 ? [0] : [])];
const file = (...chunks: number[][]): Uint8Array => {
  const body = [...ascii("WAVE"), ...chunks.flat()];
  return Uint8Array.from([...ascii("RIFF"), ...u32(body.length), ...body]);
};
const fmt = (format: number, channels: number, bits: number, rate = 48000): number[] =>
  [...u16(format), ...u16(channels), ...u32(rate), ...u32((rate * channels * bits) / 8), ...u16((channels * bits) / 8), ...u16(bits)];
const float32 = (values: number[]): number[] => [...new Uint8Array(Float32Array.from(values).buffer)];
const HALF = [0x00, 0x40, 0x00, 0xc0];

describe("WAV", () => {
  it("grava PCM de 16 bits e lê de volta com erro menor que um passo", () => {
    const next = random(9);
    for (const sampleRate of [44100, 48000]) {
      const samples = Float32Array.from({ length: 4001 }, () => next() * 2 - 1);
      const bytes = encodeWav({ samples, sampleRate });
      expect(bytes).toHaveLength(44 + 8002);
      const back = decodeWav(bytes);
      expect(back.sampleRate).toBe(sampleRate);
      expect(back.samples).toHaveLength(4001);
      expect(Math.max(...back.samples.map((v, i) => Math.abs(v - samples[i]!)))).toBeLessThanOrEqual(1 / 32768);
      expect(encodeWav(back)).toEqual(bytes);
    }
  });

  it("limita o que passa de 1 e troca amostra inválida por silêncio", () => {
    const { samples } = decodeWav(encodeWav({ samples: Float32Array.from([2, -2, NaN, Infinity]), sampleRate: 48000 }));
    expect(samples[0]).toBeCloseTo(1, 4);
    expect(samples[1]).toBe(-1);
    expect(samples[2]).toBe(0);
    expect(samples[3]).toBeCloseTo(1, 4);
    expect(decodeWav(encodeWav({ samples: new Float32Array(0), sampleRate: 48000 })).samples).toHaveLength(0);
    expect(() => encodeWav({ samples: new Float32Array(1), sampleRate: 0 })).toThrow(/Taxa/);
  });

  it("lê 16 e 24 bits e float 32, e mistura estéreo para mono", () => {
    const read = (format: number, channels: number, bits: number, data: number[]) => [...decodeWav(file(chunk("fmt ", fmt(format, channels, bits)), chunk("data", data))).samples];
    expect(read(1, 1, 16, HALF)).toEqual([0.5, -0.5]);
    expect(read(1, 2, 16, HALF)).toEqual([0]);
    expect(read(1, 1, 24, [0, 0, 0x40, 0, 0, 0xc0, 0xff, 0xff, 0xff])).toEqual([0.5, -0.5, -1 / 8388608]);
    expect(read(3, 1, 32, float32([0.25, -0.75, NaN, 5]))).toEqual([0.25, -0.75, 0, 1]);
    expect(read(3, 2, 32, float32([1, 0, -0.5, 0.5]))).toEqual([0.5, 0]);
  });

  it("aceita WAVE_FORMAT_EXTENSIBLE, blocos extras de tamanho ímpar e bytes no meio de um buffer maior", () => {
    const extensible = [...fmt(0xfffe, 1, 16), ...u16(22), ...u16(16), ...u32(4), ...u16(1), 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71];
    const bytes = file(chunk("LIST", ascii("INFOabc")), chunk("fmt ", extensible), chunk("fact", u32(2)), chunk("data", HALF), chunk("LIST", ascii("fim!")));
    expect([...decodeWav(bytes).samples]).toEqual([0.5, -0.5]);
    const larger = new Uint8Array(bytes.length + 7);
    larger.set(bytes, 3);
    expect([...decodeWav(larger.subarray(3, 3 + bytes.length)).samples]).toEqual([0.5, -0.5]);
  });

  it("aceita cabeçalho de gravação em fluxo, com tamanho 0 ou 0xFFFFFFFF", () => {
    for (const size of [0, 0xffffffff, 1000]) {
      expect([...decodeWav(file(chunk("fmt ", fmt(1, 1, 16)), chunk("data", HALF, size))).samples], `tamanho ${size}`).toEqual([0.5, -0.5]);
    }
    expect(decodeWav(file(chunk("fmt ", fmt(1, 1, 16)), chunk("data", []), chunk("LIST", ascii("INFO")))).samples).toHaveLength(0);
  });

  it("ignora meia amostra sobrando no fim", () => {
    // slice tira o byte de alinhamento que chunk acrescenta.
    expect(decodeWav(file(chunk("fmt ", fmt(1, 1, 16)), chunk("data", [...HALF, 7], 0xffffffff)).slice(0, -1)).samples).toHaveLength(2);
  });

  it("recusa arquivo malformado com erro em português", () => {
    const data = chunk("data", HALF);
    const bad: [string, Uint8Array][] = [
      ["vazio", new Uint8Array(0)],
      ["não é WAV", Uint8Array.from(ascii("isto não é um arquivo de áudio"))],
      ["sem formato", file(data)],
      ["sem dados", file(chunk("fmt ", fmt(1, 1, 16)))],
      ["formato cortado", file(chunk("fmt ", fmt(1, 1, 16).slice(0, 10)))],
      ["formato maior que o arquivo", file(chunk("fmt ", fmt(1, 1, 16), 500))],
      ["extensível cortado", file(chunk("fmt ", fmt(0xfffe, 1, 16)), data)],
      ["8 bits", file(chunk("fmt ", fmt(1, 1, 8)), data)],
      ["MP3 dentro de WAV", file(chunk("fmt ", fmt(85, 1, 16)), data)],
      ["zero canais", file(chunk("fmt ", fmt(1, 0, 16)), data)],
      ["seis canais", file(chunk("fmt ", fmt(1, 6, 16)), data)],
      ["taxa zero", file(chunk("fmt ", fmt(1, 1, 16, 0)), data)],
    ];
    for (const [name, bytes] of bad) expect(() => decodeWav(bytes), name).toThrow(/^Arquivo WAV inválido: .+\.$/);
  });

  it("nunca lê fora do arquivo, cortado em qualquer ponto ou com bytes trocados", () => {
    const whole = encodeWav({ samples: Float32Array.from({ length: 40 }, (_, i) => Math.sin(i)), sampleRate: 44100 });
    const check = (bytes: Uint8Array): void => {
      try {
        const { samples } = decodeWav(bytes);
        expect(samples.length * 2).toBeLessThanOrEqual(bytes.length);
        expect(samples.every((v) => Math.abs(v) <= 1)).toBe(true);
      } catch (error) {
        expect((error as Error).message).toMatch(/^Arquivo WAV inválido/);
      }
    };
    for (let length = 0; length <= whole.length; length++) check(whole.slice(0, length));
    const next = random(4);
    for (let round = 0; round < 3000; round++) {
      const broken = whole.slice();
      for (let k = 0; k < 3; k++) broken[Math.floor(next() * 48)] = Math.floor(next() * 256);
      check(broken);
    }
  });
});
