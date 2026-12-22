import { clamp } from "./dsp.ts";
import type { Recording } from "./types.ts";

const HEADER_BYTES = 44;
const FORMAT_PCM = 1;
const FORMAT_FLOAT = 3;
const FORMAT_EXTENSIBLE = 0xfffe;
const INT16_SCALE = 32768;
const INT24_SCALE = 8388608;
const SAMPLE_RATE_RANGE = { min: 8000, max: 384000 };

const fail = (reason: string): never => { throw new Error(`Arquivo WAV inválido: ${reason}.`); };

export function encodeWav(rec: Recording): Uint8Array {
  const { samples, sampleRate } = rec;
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) throw new Error("Taxa de amostragem inválida para gerar o WAV.");
  const dataBytes = samples.length * 2;
  const bytes = new Uint8Array(HEADER_BYTES + dataBytes);
  const view = new DataView(bytes.buffer);
  const tag = (offset: number, text: string): void => {
    for (let i = 0; i < 4; i++) bytes[offset + i] = text.charCodeAt(i);
  };
  tag(0, "RIFF"); view.setUint32(4, bytes.length - 8, true); tag(8, "WAVE");
  tag(12, "fmt "); view.setUint32(16, 16, true);
  view.setUint16(20, FORMAT_PCM, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, "data"); view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const value = Number.isNaN(samples[i]!) ? 0 : samples[i]!;
    view.setInt16(HEADER_BYTES + i * 2, clamp(Math.round(value * INT16_SCALE), -INT16_SCALE, INT16_SCALE - 1), true);
  }
  return bytes;
}

interface Format { format: number; channels: number; sampleRate: number; bits: number; bytesPerSample: number }

export function decodeWav(bytes: Uint8Array): Recording {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number): string => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (bytes.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") fail("não começa com RIFF/WAVE");

  let format: Format | undefined;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") format = readFormat(view, body, size);
    if (id === "data") {
      if (!format) return fail("os dados vêm antes da descrição do formato");
      const available = bytes.length - body;
      // Gravadores em fluxo não sabem o tamanho e deixam 0 ou 0xFFFFFFFF no cabeçalho.
      const streaming = size > available || (size === 0 && !isChunkList(view, tag, body));
      return { samples: readSamples(view, body, streaming ? available : size, format), sampleRate: format.sampleRate };
    }
    offset = body + size + (size % 2);
  }
  return fail(format ? "não tem dados de áudio" : "não tem a descrição do formato");
}

/** Diz se o resto do arquivo é uma sequência exata de blocos, e não áudio solto. */
function isChunkList(view: DataView, tag: (offset: number) => string, start: number): boolean {
  let offset = start;
  while (offset + 8 <= view.byteLength) {
    if (!/^[\x20-\x7e]{4}$/.test(tag(offset))) return false;
    const size = view.getUint32(offset + 4, true);
    offset += 8 + size + (size % 2);
  }
  return offset === view.byteLength || offset === view.byteLength + 1;
}

function readFormat(view: DataView, body: number, size: number): Format {
  if (size < 16 || body + size > view.byteLength) fail("a descrição do formato está cortada");
  let format = view.getUint16(body, true);
  const channels = view.getUint16(body + 2, true);
  const sampleRate = view.getUint32(body + 4, true);
  const blockBytes = view.getUint16(body + 12, true);
  const bits = view.getUint16(body + 14, true);
  if (format === FORMAT_EXTENSIBLE) {
    if (size < 40) fail("a descrição estendida do formato está cortada");
    // Os dois primeiros bytes do GUID repetem o código simples do formato.
    format = view.getUint16(body + 24, true);
  }
  const supported = (format === FORMAT_PCM && (bits === 16 || bits === 24)) || (format === FORMAT_FLOAT && bits === 32);
  if (!supported) fail(`formato ${format} com ${bits} bits não é aceito; use PCM de 16 ou 24 bits ou float de 32`);
  if (channels !== 1 && channels !== 2) fail(`${channels} canais não são aceitos; use mono ou estéreo`);
  if (sampleRate < SAMPLE_RATE_RANGE.min || sampleRate > SAMPLE_RATE_RANGE.max) fail(`taxa de ${sampleRate} Hz fora do aceito`);
  if (blockBytes !== (channels * bits) / 8) fail("o tamanho do bloco não combina com o formato");
  return { format, channels, sampleRate, bits, bytesPerSample: bits / 8 };
}

function readSamples(view: DataView, body: number, size: number, format: Format): Float32Array {
  const { channels, bytesPerSample } = format;
  const read = sampleReader(view, format);
  const count = Math.floor(size / (channels * bytesPerSample));
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += read(body + (i * channels + c) * bytesPerSample);
    samples[i] = sum / channels;
  }
  return samples;
}

function sampleReader(view: DataView, { format, bits }: Format): (offset: number) => number {
  if (format === FORMAT_FLOAT) {
    return (offset) => {
      const value = view.getFloat32(offset, true);
      return Number.isFinite(value) ? clamp(value, -1, 1) : 0;
    };
  }
  if (bits === 16) return (offset) => view.getInt16(offset, true) / INT16_SCALE;
  return (offset) => (view.getInt16(offset + 1, true) * 256 + view.getUint8(offset)) / INT24_SCALE;
}
