/** Mexe no WAV sem decodificar, para o estéreo e a resolução originais chegarem intactos ao Lyria. */
export interface WavInfo { sampleRate: number; channels: number; bitsPerSample: number; blockAlign: number; dataStart: number; dataBytes: number; durationSec: number }

const tag = (view: DataView, at: number): string => String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(at + i)));

export function readWavInfo(bytes: Uint8Array): WavInfo {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || tag(view, 0) !== "RIFF" || tag(view, 8) !== "WAVE") throw new Error("o arquivo não é um WAV válido");
  let format: Pick<WavInfo, "sampleRate" | "channels" | "bitsPerSample" | "blockAlign"> | undefined;
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (tag(view, at) === "fmt " && body + 16 <= bytes.length) {
      format = {
        channels: view.getUint16(body + 2, true), sampleRate: view.getUint32(body + 4, true),
        blockAlign: view.getUint16(body + 12, true), bitsPerSample: view.getUint16(body + 14, true),
      };
    }
    if (tag(view, at) === "data") {
      if (!format || format.blockAlign === 0 || format.sampleRate === 0) throw new Error("o WAV está sem a descrição do formato");
      // Gravadores que não terminam o arquivo deixam um tamanho errado no cabeçalho.
      const available = Math.min(size, bytes.length - body);
      const dataBytes = available - (available % format.blockAlign);
      return { ...format, dataStart: body, dataBytes, durationSec: dataBytes / format.blockAlign / format.sampleRate };
    }
    at = body + size + (size % 2);
  }
  throw new Error("o WAV está sem áudio");
}

/** Repete o áudio inteiro, sem emenda nem silêncio, até passar de minSec. */
export function repeatWav(bytes: Uint8Array, minSec: number): { bytes: Uint8Array; times: number; durationSec: number } {
  const info = readWavInfo(bytes);
  if (info.dataBytes === 0) throw new Error("o WAV está vazio");
  const times = Math.max(1, Math.ceil(minSec / info.durationSec));
  const dataBytes = info.dataBytes * times;
  const out = new Uint8Array(info.dataStart + dataBytes + (dataBytes % 2));
  out.set(bytes.subarray(0, info.dataStart));
  const data = bytes.subarray(info.dataStart, info.dataStart + info.dataBytes);
  for (let i = 0; i < times; i++) out.set(data, info.dataStart + i * info.dataBytes);
  const view = new DataView(out.buffer);
  view.setUint32(4, out.length - 8, true);
  view.setUint32(info.dataStart - 4, dataBytes, true);
  return { bytes: out, times, durationSec: info.durationSec * times };
}
