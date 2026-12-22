import { hasSound, soundBuffer, soundKey, storeSound, type Sound } from "./tones.ts";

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

function prepare(sound: Sound): Promise<void> {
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

export const prepareSounds = async (sounds: readonly Sound[]): Promise<void> => { await Promise.all(sounds.map(prepare)); };
