import { clock, songSeconds } from "@songdev/core";
import { useRef } from "react";
import { useStudio } from "../state/studio.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { downloadProject } from "./download.ts";
import { useDownload } from "./song-controls.tsx";

/** Dois arquivos para duas coisas: continuar editando, ou só ouvir. */
export function DownloadMenu({ off }: { off: boolean }) {
  const { rendering, download } = useDownload();
  const song = useStudio((s) => s.song);
  const menu = useRef<HTMLDivElement>(null);
  const closed = off || rendering;
  const place = (button: HTMLElement) => {
    const { bottom, right } = button.getBoundingClientRect();
    menu.current!.style.top = `${bottom + 8}px`;
    menu.current!.style.right = `${Math.max(16, document.documentElement.clientWidth - right)}px`;
  };
  const pick = (act: () => void) => () => { menu.current?.hidePopover(); act(); };
  return (
    <>
      <Button className="bt so-largo" aria-label={rendering ? "Gerando" : "Baixar"} title="Baixar o projeto ou o som" off={closed} popoverTarget={closed ? undefined : "baixar"} onClick={(e) => place(e.currentTarget)}>
        <Icon name="download" /><span className="baixar">{rendering ? "Gerando" : "Baixar"}</span>
      </Button>
      <div id="baixar" className="menu" ref={menu} popover="auto" role="group" aria-label="Baixar">
        <button type="button" onClick={pick(downloadProject)}><Icon name="open" /><span><strong>Projeto</strong><small>Para continuar editando depois, aqui ou em outro computador</small></span></button>
        <button type="button" onClick={pick(() => void download())}><Icon name="sound" /><span><strong>WAV</strong><small>{song.sections ? `A música inteira, com ${clock(songSeconds(song))}` : "Uma volta do loop"}, para ouvir ou usar em outro programa</small></span></button>
      </div>
    </>
  );
}
