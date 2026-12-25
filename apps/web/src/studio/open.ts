import { hasSections, OpenRequestSchema, PROJECT } from "@songdev/core";
import { useEffect, useState } from "react";
import { songInside } from "../audio/wav.ts";
import { openSong, showNotice, useStudio } from "../state/studio.ts";
import { confirmFirst } from "../ui/Confirm.tsx";

/** O que há em um arquivo: a música, ainda sem conferir, ou por que ela não está lá. */
export async function songIn(file: Blob): Promise<{ song: unknown } | "só som" | "outro"> {
  const inWav = await songInside(file);
  if (inWav !== null) return inWav === undefined ? "só som" : { song: inWav };
  // Um projeto tem poucos quilobytes: o maior possível não chega perto disto.
  if (file.size > 20_000_000) return "outro";
  try {
    const project = JSON.parse(await file.text()) as { app?: unknown; song?: unknown } | null;
    return project?.app === PROJECT.app ? { song: project.song } : "outro";
  } catch { return "outro"; }
}

/** Abre um projeto, ou um WAV baixado do app: as partes voltam como estavam. */
export async function openFile(file: File): Promise<void> {
  const found = await songIn(file).catch(() => "outro" as const);
  if (found === "outro") return showNotice(`“${file.name}” não é um projeto nem um WAV daqui. Escolha um arquivo ${PROJECT.extension}, ou um WAV que você baixou do app.`);
  if (found === "só som") return showNotice(`“${file.name}”, gravado ${when(new Date(file.lastModified))}, só tem o som, sem as partes para editar. Procure um arquivo mais novo, de preferência o do projeto, que termina em ${PROJECT.extension}.`);
  const checked = OpenRequestSchema.safeParse(found);
  if (!checked.success) return showNotice(`Não consegui ler a música de “${file.name}”. Ele pode ter saído de uma versão mais nova do app; atualize e tente de novo.`);
  if (useStudio.getState().song.parts.length > 0 && !(await confirmFirst(`Abrir “${file.name}” troca a música que está na tela. Para voltar a ela, use Desfazer.`, "Abrir"))) return;
  const opened = await openSong(checked.data.song, file.name);
  if (opened && hasSections(found.song)) showNotice(`“${file.name}” tem seções, como verso e refrão, e esta versão toca um loop só. Guarde esse arquivo: a divisão só continua nele.`);
}
const when = (date: Date): string => `em ${date.toLocaleDateString("pt-BR")} às ${date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;

/** O navegador pode descartar o campo antes de a pessoa escolher, se ninguém o guardar. */
let field: HTMLInputElement | null = null;
export function pickFile(): void {
  field = document.createElement("input");
  field.type = "file";
  // No celular, uma extensão que o sistema não conhece deixaria o projeto apagado na lista.
  if (matchMedia("(pointer: fine)").matches) field.accept = `${PROJECT.extension},.wav`;
  field.onchange = () => { const file = field?.files?.[0]; field = null; if (file) void openFile(file); };
  field.click();
}

/** Soltar o arquivo na tela também abre. Verdadeiro enquanto há um arquivo por cima dela. */
export function useFileDrop(busy: boolean): boolean {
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
      if (file && !busy) void openFile(file);
    };
    addEventListener("dragover", drag); addEventListener("dragleave", leave); addEventListener("drop", drop);
    return () => { removeEventListener("dragover", drag); removeEventListener("dragleave", leave); removeEventListener("drop", drop); };
  }, [busy]);
  return over;
}
