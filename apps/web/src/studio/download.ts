import { hasKey, keyLabel, type Song } from "@songdev/core";
import { renderSong } from "../audio/render.ts";
import { attachSong, encodePcm16 } from "../audio/wav.ts";
import { audioContext } from "../state/audio.ts";
import { showNotice, useStudio } from "../state/studio.ts";

/** O arquivo de projeto: a música inteira, sem o som. `app` diz de onde ele veio. */
export const PROJECT = { extension: ".songdev", app: "SongDeveloper" } as const;

/**
 * O som em WAV estéreo: a música inteira, ou uma volta do loop com as caudas da volta anterior no começo.
 * As partes vão junto, para o app abrir o arquivo de novo.
 */
export async function downloadWav(): Promise<void> {
  const { song } = useStudio.getState();
  try {
    const buffer = await renderSong(song, audioContext().sampleRate);
    save(attachSong(encodePcm16([buffer.getChannelData(0), buffer.getChannelData(1)], buffer.sampleRate), song), "audio/wav", fileName(song, new Date(), ".wav"));
  } catch (error) {
    console.warn("exportação", error);
    showNotice("Não consegui gerar o WAV. Tente de novo com menos partes.");
  }
}

export function downloadProject(): void {
  const { song } = useStudio.getState();
  save(JSON.stringify({ app: PROJECT.app, song }), "application/octet-stream", fileName(song, new Date(), PROJECT.extension));
}

/** Com a hora, dois arquivos da mesma música não ficam com nomes quase iguais. */
export function fileName(song: Song, now: Date, extension: string): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const when = `${two(now.getDate())}-${two(now.getMonth() + 1)} ${two(now.getHours())}h${two(now.getMinutes())}m${two(now.getSeconds())}`;
  // Sem acento: em alguns sistemas o navegador troca o nome inteiro por "download".
  return `${song.sections ? "musica" : "loop"} ${song.bpm} bpm${hasKey(song) ? ` ${keyLabel(song.key)}` : ""} ${when}${extension}`.normalize("NFD").replace(/\p{M}/gu, "");
}

function save(content: BlobPart, type: string, name: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
