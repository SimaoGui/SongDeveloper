import { prepareRecorded, recordedNote } from "./recordings.ts";
import { hasSound, soundBuffer, soundKey, storeSound, type Sound } from "./tones.ts";
import type { Need } from "./voices.ts";

/**
 * Calcula os sons antes da hora, em um Worker: cada nota de piano custa dezenas de milésimos,
 * e na linha principal isso atrasaria as outras notas do loop.
 */
const waiting = new Map<string, { promise: Promise<void>; done: () => void }>();
let worker: Worker | null | undefined;

function open(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL("./tones.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data: { sound, samples } }: MessageEvent<{ sound: Sound; samples: Float32Array<ArrayBuffer> }>) => { storeSound(sound, samples); finish(sound); };
    // Sem Worker os sons nascem na hora de tocar, como último recurso.
    worker.onerror = () => { worker = null; for (const { done } of waiting.values()) done(); waiting.clear(); };
  } catch { worker = null; }
  return worker;
}

function finish(sound: Sound): void {
  waiting.get(soundKey(sound))?.done();
  waiting.delete(soundKey(sound));
}

function compute(sound: Sound): Promise<void> {
  if (hasSound(sound)) return Promise.resolve();
  const key = soundKey(sound);
  const known = waiting.get(key);
  if (known) return known.promise;
  let done = () => {};
  const promise = new Promise<void>((resolve) => { done = resolve; });
  waiting.set(key, { promise, done });
  const target = open();
  if (target) target.postMessage(sound);
  else setTimeout(() => { soundBuffer(sound); finish(sound); });
  return promise;
}

/** Quanto a gravação pode demorar antes de valer a pena calcular o som que a substitui. */
const SPARE_AFTER_MS = 200;

async function prepare({ sound, recording }: Need): Promise<void> {
  if (!recording) { if (sound) await compute(sound); return; }
  const { timbre, midi, rate } = recording;
  if (recordedNote(timbre, midi, rate)) return;
  const slow = sound && setTimeout(() => void compute(sound), SPARE_AFTER_MS);
  try { await prepareRecorded(timbre, midi, rate); }
  catch (error) {
    console.warn("timbre", error);
    if (sound) await compute(sound);
  } finally { clearTimeout(slow); }
}

export const prepareSounds = async (needs: readonly Need[]): Promise<void> => { await Promise.all(needs.map(prepare)); };
