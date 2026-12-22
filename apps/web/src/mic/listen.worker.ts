import type { Key } from "@songdev/core";
import type { DrumProfile, Recording } from "@songdev/listen";
import type { Heard, Placing, SingMode } from "./analyse.ts";
import { hear } from "./hear.ts";

export interface ListenJob { id: number; recording: Recording; mode: SingMode; placing: Placing; key: Key | null; profile: DrumProfile | undefined; denoise: boolean }
export type ListenReply = { id: number; heard: Heard } | { id: number; error: string };

self.onmessage = async ({ data: { id, recording, mode, placing, key, profile, denoise } }: MessageEvent<ListenJob>) => {
  try {
    const heard = await hear(recording, mode, placing, key, profile, denoise);
    self.postMessage({ id, heard } satisfies ListenReply, { transfer: heard.clean ? [heard.clean.samples.buffer] : [] });
  } catch (error) { self.postMessage({ id, error: String(error) } satisfies ListenReply); }
};
