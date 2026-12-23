import type { Ear } from "@songdev/listen";
import type { Heard } from "./analyse.ts";
import { hear, openEar, type HearJob } from "./hear.ts";

export type ListenMessage =
  /** Um canto começou, e o som dele vem aos pedaços. */
  | { type: "follow"; sampleRate: number; denoise: boolean }
  | { type: "sound"; samples: Float32Array }
  /** `followed`: o começo da gravação já veio aos pedaços, e aqui está só o que faltava. */
  | { type: "hear"; id: number; job: HearJob; followed: boolean };
export type ListenReply = { id: number; heard: Heard } | { id: number; error: string };

let ear: Ear | null = null;

async function receive(message: ListenMessage): Promise<void> {
  if (message.type === "follow") { ear?.close(); ear = null; ear = await openEar(message.sampleRate, message.denoise); }
  else if (message.type === "sound") ear?.push(message.samples);
  else {
    const { id, job, followed } = message, mine = followed ? ear : null;
    if (followed) ear = null;
    try {
      if (followed && !mine) throw new Error("o começo do canto se perdeu");
      const heard = await hear(job, mine ?? undefined);
      self.postMessage({ id, heard } satisfies ListenReply, { transfer: heard.clean ? [heard.clean.samples.buffer] : [] });
    } catch (error) { self.postMessage({ id, error: String(error) } satisfies ListenReply); }
  }
}

/** Abrir o supressor demora: o que chega nesse meio tempo espera a vez. */
let queue = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<ListenMessage>) => {
  queue = queue.then(() => receive(data)).catch((error: unknown) => { console.warn("canto ao vivo", error); ear = null; });
};
