import { OpenRequestSchema } from "@songdev/core";
import { useEffect, useState } from "react";
import { songInside } from "../audio/wav.ts";
import { openSong, showNotice, useStudio } from "../state/studio.ts";
import { confirmFirst } from "../ui/Confirm.tsx";

/** Abre um WAV baixado do app: as partes voltam como estavam quando ele foi gerado. */
export async function openWav(file: File): Promise<void> {
  const found = await songInside(file).catch(() => null);
  if (found === null) return showNotice("Esse arquivo não é um WAV. Escolha um que você baixou daqui.");
  if (found === undefined) return showNotice("Esse WAV só tem o som, sem as partes para editar. Isso acontece com os que não saíram daqui, com os baixados antes desta função e com os que passaram por outro programa.");
  const checked = OpenRequestSchema.safeParse({ song: found });
  if (!checked.success) return showNotice("Não consegui ler a música desse WAV. Ele pode ter saído de uma versão mais nova do app; atualize e tente de novo.");
  if (useStudio.getState().song.parts.length > 0 && !(await confirmFirst("Abrir esse WAV troca a música que está na tela. Para voltar a ela, use Desfazer.", "Abrir"))) return;
  await openSong(checked.data.song, file.name);
}

/** O navegador pode descartar o campo antes de a pessoa escolher, se ninguém o guardar. */
let field: HTMLInputElement | null = null;
export function pickWav(): void {
  field = document.createElement("input");
  field.type = "file";
  field.accept = ".wav,audio/wav,audio/x-wav";
  field.onchange = () => { const file = field?.files?.[0]; field = null; if (file) void openWav(file); };
  field.click();
}

/** Soltar o arquivo na tela também abre. Verdadeiro enquanto há um arquivo por cima dela. */
export function useWavDrop(busy: boolean): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const withFile = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return false;
      // Mesmo sem poder abrir agora: o navegador sairia da página para tocar o arquivo, e o canto se perderia.
      event.preventDefault();
      return true;
    };
    const drag = (event: DragEvent) => { if (withFile(event)) setOver(!busy); };
    // Só vale quando o arquivo sai da janela; entre um elemento e outro, há para onde ir.
    const leave = (event: DragEvent) => { if (!event.relatedTarget) setOver(false); };
    const drop = (event: DragEvent) => {
      if (!withFile(event)) return;
      setOver(false);
      const file = event.dataTransfer!.files[0];
      if (file && !busy) void openWav(file);
    };
    addEventListener("dragover", drag); addEventListener("dragleave", leave); addEventListener("drop", drop);
    return () => { removeEventListener("dragover", drag); removeEventListener("dragleave", leave); removeEventListener("drop", drop); };
  }, [busy]);
  return over;
}
