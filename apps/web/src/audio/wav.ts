/** WAV PCM de 16 bits, com um ou mais canais do mesmo tamanho. */
export function encodePcm16(channels: readonly Float32Array[], sampleRate: number): Uint8Array<ArrayBuffer> {
  const count = channels.length;
  const frames = channels[0]?.length ?? 0;
  const bytes = new Uint8Array(44 + frames * count * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => { for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i); };
  text(0, "RIFF"); view.setUint32(4, bytes.length - 8, true); text(8, "WAVE");
  text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, count, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * count * 2, true);
  view.setUint16(32, count * 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, frames * count * 2, true);
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (const channel of channels) {
      const x = Math.min(1, Math.max(-1, channel[i]!));
      view.setInt16(at, Math.round(x * 32767), true);
      at += 2;
    }
  }
  return bytes;
}

/** O trecho do arquivo em que a música viaja, em JSON. Quem só toca o WAV pula os trechos que não conhece. */
const SONG_CHUNK = "SDev";

/** Guarda a música no fim do WAV, para o app abrir o arquivo com as partes editáveis. */
export function attachSong(wav: Uint8Array, song: unknown): Uint8Array<ArrayBuffer> {
  const json = new TextEncoder().encode(JSON.stringify(song));
  // Todo trecho começa em posição par.
  const at = wav.length + (wav.length % 2);
  const bytes = new Uint8Array(at + 8 + json.length + (json.length % 2));
  bytes.set(wav);
  bytes.set(new TextEncoder().encode(SONG_CHUNK), at);
  bytes.set(json, at + 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(at + 4, json.length, true);
  view.setUint32(4, bytes.length - 8, true);
  return bytes;
}

/** A música guardada no arquivo, ainda sem conferir. `null`: não é um WAV. `undefined`: é, mas só tem som. */
export async function songInside(file: Blob): Promise<unknown> {
  // Lê só os cabeçalhos: o som pode ter centenas de megabytes.
  const read = async (from: number, size: number) => new Uint8Array(await file.slice(from, from + size).arrayBuffer());
  const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);
  const head = await read(0, 12);
  if (text(head.subarray(0, 4)) !== "RIFF" || text(head.subarray(8, 12)) !== "WAVE") return null;
  for (let at = 12; at + 8 <= file.size;) {
    const chunk = await read(at, 8);
    const size = new DataView(chunk.buffer).getUint32(4, true);
    if (text(chunk.subarray(0, 4)) === SONG_CHUNK) {
      try { return JSON.parse(new TextDecoder().decode(await read(at + 8, size))) as unknown; } catch { return undefined; }
    }
    at += 8 + size + (size % 2);
  }
  return undefined;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
