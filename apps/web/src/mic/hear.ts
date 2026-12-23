import type { Key } from "@songdev/core";
import { Ear, type DrumProfile, type Recording } from "@songdev/listen";
import { hearBeat, hearMelody, type Heard, type Placing, type SingMode } from "./analyse.ts";
import { loadRnnoise } from "./noise.ts";

export interface HearJob {
  /** A gravação inteira, ou só o fim dela, se um ouvido já ouviu o começo. */
  recording: Recording;
  mode: SingMode;
  placing: Placing;
  key: Key | null;
  profile?: DrumProfile | undefined;
  denoise: boolean;
  /** Juntar as voltas em que a pessoa repetiu a frase. */
  join: boolean;
  /** Separar o que a pessoa falou do que ela cantou. */
  split: boolean;
}

/** Na batida o som fica como veio: "ts" e "pá" são ruído, e o supressor os apagaria. */
export async function hear({ recording, mode, placing, key, profile, denoise, join, split }: HearJob, ear?: Ear): Promise<Heard> {
  if (mode === "batida") return hearBeat(recording, placing, profile);
  ear ??= await openEar(recording.sampleRate, denoise);
  return hearMelody(ear.finish(recording.samples), placing, key, { join, split });
}

export const openEar = async (sampleRate: number, denoise: boolean): Promise<Ear> => new Ear(sampleRate, denoise ? await loadRnnoise() : null);
