import { keyLabel } from "@songdev/core";
import { renderLoop } from "../audio/render.ts";
import { encodePcm16 } from "../audio/wav.ts";
import { audioContext } from "../state/audio.ts";
import { currentSamples } from "../state/samples.ts";
import { showNotice, useStudio } from "../state/studio.ts";

/** Uma volta do loop em WAV estéreo, com as caudas da volta anterior no começo. */
export async function downloadLoop(): Promise<void> {
  const { song } = useStudio.getState();
  try {
    const sounds = currentSamples();
    const buffer = await renderLoop(song, { sampleRate: audioContext().sampleRate, samples: sounds && ((ctx) => sounds.forContext(ctx, song)) });
    const bytes = encodePcm16([buffer.getChannelData(0), buffer.getChannelData(1)], buffer.sampleRate);
    const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
    const link = document.createElement("a");
    link.href = url;
    // Sem acento: em alguns sistemas o navegador troca o nome inteiro por "download".
    link.download = `loop ${song.bpm} bpm ${keyLabel(song.key)}.wav`.normalize("NFD").replace(/\p{M}/gu, "");
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (error) {
    console.warn("exportação", error);
    showNotice("Não consegui gerar o WAV. Tente de novo com menos partes.");
  }
}
