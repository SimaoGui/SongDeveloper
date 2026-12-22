import type { Key } from "@songdev/core";
import type { DrumProfile, Recording } from "@songdev/listen";
import { listen, type Heard, type Placing, type SingMode } from "./analyse.ts";

export interface ListenJob { id: number; recording: Recording; mode: SingMode; placing: Placing; key: Key | null; profile: DrumProfile | undefined }
export type ListenReply = { id: number; heard: Heard } | { id: number; error: string };

self.onmessage = ({ data: { id, recording, mode, placing, key, profile } }: MessageEvent<ListenJob>) => {
  let reply: ListenReply;
  try { reply = { id, heard: listen(recording, mode, placing, key, profile) }; }
  catch (error) { reply = { id, error: String(error) }; }
  self.postMessage(reply);
};
