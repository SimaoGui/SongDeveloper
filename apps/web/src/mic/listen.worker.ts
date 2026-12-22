import { listen, type Heard, type SingMode } from "./analyse.ts";
import type { DrumProfile, Recording } from "@songdev/listen";

export interface ListenJob { id: number; recording: Recording; mode: SingMode; profile: DrumProfile | undefined }
export type ListenReply = { id: number; heard: Heard } | { id: number; error: string };

self.onmessage = ({ data: { id, recording, mode, profile } }: MessageEvent<ListenJob>) => {
  let reply: ListenReply;
  try { reply = { id, heard: listen(recording, mode, profile) }; }
  catch (error) { reply = { id, error: String(error) }; }
  self.postMessage(reply);
};
