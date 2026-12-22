import type { Key } from "@songdev/core";
import type { DrumProfile, Recording } from "@songdev/listen";
import { listen, type Heard, type Placing, type SingMode } from "./analyse.ts";
import { loadRnnoise } from "./noise.ts";

/** Ouve uma gravação inteira. Na batida o som fica como veio: "ts" e "pá" são ruído, e o supressor os apagaria. */
export async function hear(recording: Recording, mode: SingMode, placing: Placing, key: Key | null, profile?: DrumProfile, denoise = false): Promise<Heard> {
  return listen(recording, mode, placing, key, profile, denoise && mode === "melodia" ? await loadRnnoise() : null);
}
