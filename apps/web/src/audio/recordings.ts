import type { TimbreId } from "@songdev/core";
import { nearest, prepareRecording, readPack, type Pack, type Recording } from "./pack.ts";

/** Uma nota gravada, pronta para tocar em qualquer altura próxima. */
export interface Recorded { buffer: AudioBuffer; loop: { start: number; end: number } | null; held: boolean; recording: Recording }

/**
 * Os arquivos dos timbres vêm com o app. Cada um é lido inteiro uma vez, e só as notas que a música usa são abertas:
 * um timbre completo ocuparia dezenas de megabytes de memória.
 */
const files = new Map<TimbreId, Promise<Pack>>();
const open = new Map<TimbreId, Pack>();
const ready = new Map<string, Recorded>();
const opening = new Map<string, Promise<void>>();
const LIMIT = 120;
/** Timbres em uso, por quem usa. As notas deles não saem da memória, por mais que sejam. */
const kept = new Map<"loop" | "wav", ReadonlySet<string>>();
export function keepRecorded(owner: "loop" | "wav", needs: readonly { recording?: { timbre: TimbreId; rate: number } }[]): void {
  kept.set(owner, new Set(needs.flatMap(({ recording: r }) => (r ? [`${r.timbre}/${r.rate}`] : []))));
}
/** Solta as notas há mais tempo sem uso. */
function trim(): void {
  for (const key of ready.keys()) {
    if (ready.size <= LIMIT) return;
    const [timbre, , rate] = key.split("/");
    if (![...kept.values()].some((used) => used.has(`${timbre}/${rate}`))) ready.delete(key);
  }
}
const keyOf = (timbre: TimbreId, midi: number, rate: number) => `${timbre}/${midi}/${rate}`;

function fetchPack(timbre: TimbreId): Promise<Pack> {
  let file = files.get(timbre);
  if (!file) {
    files.set(timbre, file = (async () => {
      const response = await fetch(`${import.meta.env.BASE_URL}timbres/${timbre}.bin`);
      if (!response.ok) throw new Error(`timbre ${timbre}: ${response.status}`);
      const pack = readPack(await response.arrayBuffer());
      open.set(timbre, pack);
      return pack;
    })());
    // A falha não fica guardada: o próximo pedido tenta de novo.
    file.catch((error: unknown) => { files.delete(timbre); console.warn(`timbre ${timbre}`, error); });
  }
  return file;
}

/** Deixa pronta a gravação mais próxima da nota. Rejeita se não der, e quem toca usa o sintetizador. */
export async function prepareRecorded(timbre: TimbreId, midi: number, rate: number): Promise<void> {
  const { notes, held } = await fetchPack(timbre);
  const { audio, ...recording } = nearest(notes, midi);
  const key = keyOf(timbre, recording.midi, rate);
  if (ready.has(key)) return;
  let decoding = opening.get(key);
  if (!decoding) {
    opening.set(key, decoding = (async () => {
      // O contexto só empresta o decodificador, que já entrega na taxa pedida. O arquivo é copiado porque ele fica com o que recebe.
      const decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(audio.slice().buffer);
      const source = Array.from({ length: decoded.numberOfChannels }, (_, c) => decoded.getChannelData(c));
      const { channels, loop } = prepareRecording(source, rate, recording);
      const buffer = new AudioBuffer({ length: channels[0]!.length, sampleRate: rate, numberOfChannels: channels.length });
      channels.forEach((samples, c) => buffer.copyToChannel(samples, c));
      ready.set(key, { buffer, loop: loop && { start: loop.start / rate, end: loop.end / rate }, held, recording });
      trim();
    })().finally(() => opening.delete(key)));
  }
  await decoding;
}

/** A gravação mais próxima da nota, ou null enquanto ela não estiver pronta. */
export function recordedNote(timbre: TimbreId, midi: number, rate: number): Recorded | null {
  const pack = open.get(timbre);
  if (!pack) return null;
  const key = keyOf(timbre, nearest(pack.notes, midi).midi, rate);
  const found = ready.get(key);
  if (!found) return null;
  // Vai para o fim da fila: sai primeiro quem está há mais tempo sem uso.
  ready.delete(key);
  ready.set(key, found);
  return found;
}
