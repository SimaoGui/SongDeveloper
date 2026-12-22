import { SampledSounds } from "../audio/sampled.ts";
import { audioContext, studioEngine } from "./audio.ts";
import { showNotice, useStudio } from "./studio.ts";

let sounds: SampledSounds | null = null;
export const currentSamples = (): SampledSounds | null => sounds;

const FAILED = "Os sons gravados não carregaram; a internet pode ter falhado. A música continua com os sintetizadores.";

export async function setSampledSounds(on: boolean): Promise<void> {
  if (!on) {
    if (sounds) studioEngine().setSamples(null);
    sounds?.dispose();
    sounds = null;
    useStudio.setState({ samples: "off" });
    return;
  }
  if (sounds) return;
  useStudio.setState({ samples: "loading" });
  try {
    sounds = await SampledSounds.create(audioContext());
    studioEngine().setSamples(sounds);
    await load();
  } catch (error) { failed(error); }
}

async function load(): Promise<void> {
  const loading = sounds;
  if (!loading) return;
  useStudio.setState({ samples: "loading" });
  try {
    await loading.prepare(useStudio.getState().song);
    if (sounds === loading) useStudio.setState({ samples: "on" });
  } catch (error) { if (sounds === loading) failed(error); }
}

function failed(error: unknown): void {
  console.warn("sons gravados", error);
  if (sounds) studioEngine().setSamples(null);
  sounds?.dispose();
  sounds = null;
  useStudio.setState({ samples: "failed" });
  showNotice(FAILED);
}

// Uma parte nova ou um instrumento trocado pode precisar de outros arquivos.
const needs = (parts: readonly { id: string; instrument: string }[]) => parts.map((p) => `${p.id}:${p.instrument}`).join();
useStudio.subscribe((state, before) => {
  if (sounds && needs(state.song.parts) !== needs(before.song.parts)) void load();
});
