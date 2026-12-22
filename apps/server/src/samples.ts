import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { SampleUploadSchema, type SampleList } from "@songdev/core";
import { writeAtomic } from "./store.ts";

/** Devolve os bytes se for mesmo um WAV em base64; senão, null. */
export function decodeWavBase64(base64: string): Buffer | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const bytes = Buffer.from(base64, "base64");
  const tag = (at: number) => bytes.toString("latin1", at, at + 4);
  return bytes.length >= 44 && tag(0) === "RIFF" && tag(8) === "WAVE" ? bytes : null;
}

export async function saveSample(dir: string, id: string, bytes: Uint8Array): Promise<void> {
  await mkdir(dir, { recursive: true });
  // O id já passou por SampleUploadSchema, que só aceita letras, números e hífens.
  await writeAtomic(join(dir, `${id}.wav`), bytes);
}

export async function listSamples(dir: string): Promise<SampleList> {
  let files: string[];
  try {
    files = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { recorded: [] };
    throw error;
  }
  const ids = files.filter((f) => f.endsWith(".wav")).map((f) => f.slice(0, -4));
  return { recorded: ids.filter((id) => SampleUploadSchema.shape.id.safeParse(id).success).sort() };
}
