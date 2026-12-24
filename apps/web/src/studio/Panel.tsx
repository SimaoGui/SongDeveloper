import { sectionLabel } from "@songdev/core";
import { useEffect, useLayoutEffect, useRef, type FocusEvent } from "react";
import { closePanel, usePanel, type PanelName } from "../state/panel.ts";
import { useStudio } from "../state/studio.ts";
import { mainButton } from "../ui/hooks.ts";
import { Icon } from "../ui/icons.tsx";
import { capital } from "../ui/instruments.ts";
import { MusicPanel } from "./MusicPanel.tsx";
import { RequestsPanel } from "./RequestsPanel.tsx";
import { SectionPanel } from "./SectionPanel.tsx";
import { SettingsPanel } from "./SettingsPanel.tsx";
import { SoundPanel } from "./SoundPanel.tsx";

const NAMES = { pedidos: "Pedidos", musica: "Música", ajustes: "Ajustes" };

/** Ao lado da música no computador; por cima dela em telas menores. */
export function Panel({ panel }: { panel: PanelName }) {
  const part = useStudio((s) => s.song.parts.find((p) => p.id === s.selected));
  const sections = useStudio((s) => s.song.sections), opened = usePanel((s) => s.section);
  const section = sections?.find((s) => s.id === opened);
  const aside = useRef<HTMLElement>(null), veil = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  const covers = () => veil.current !== null && getComputedStyle(veil.current).display !== "none";

  // O foco entra no painel, também quando ele passa a mostrar outra parte ou outra seção.
  const shown = panel === "som" ? part?.id : panel === "secao" ? opened : panel;
  useLayoutEffect(() => {
    const element = aside.current;
    if (!element || element.contains(document.activeElement)) return;
    opener.current = document.activeElement;
    element.focus({ preventScroll: true });
  }, [shown]);
  // Quando fecha, o foco volta para quem o abriu.
  useLayoutEffect(() => {
    const element = aside.current!;
    return () => {
      if (document.activeElement !== veil.current && !element.contains(document.activeElement)) return;
      queueMicrotask(() => {
        const back = opener.current;
        if (element.isConnected) return;
        (back instanceof HTMLElement && back !== document.body && back.isConnected ? back : document.querySelector<HTMLElement>(".faixa-nome") ?? mainButton())?.focus({ preventScroll: true });
      });
    };
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("dialog[open]")) closePanel(); };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  // Por cima da música, sair do painel com o Tab levaria a botões que ninguém vê.
  const leave = ({ currentTarget, relatedTarget }: FocusEvent) => {
    if (relatedTarget instanceof Element && relatedTarget !== veil.current && !currentTarget.contains(relatedTarget) && !relatedTarget.closest("dialog") && covers()) closePanel();
  };

  if ((panel === "som" && !part) || (panel === "secao" && !section)) return null;
  const name = panel === "som" ? capital(part!.name) : panel === "secao" ? sectionLabel(sections!, section!) : NAMES[panel];
  return (
    <>
      <button type="button" className="veu" ref={veil} tabIndex={-1} aria-label="Fechar" onClick={closePanel} />
      <aside className="painel" aria-label={name} ref={aside} tabIndex={-1} onBlur={leave}>
        <header><h2>{name}</h2><button type="button" className="bt so-ic" aria-label="Fechar" title="Fechar" onClick={closePanel}><Icon name="close" /></button></header>
        <div className="painel-corpo">
          {panel === "som" ? <SoundPanel key={part!.id} part={part!} /> : panel === "secao" ? <SectionPanel key={section!.id} section={section!} /> : panel === "pedidos" ? <RequestsPanel /> : panel === "musica" ? <MusicPanel /> : <SettingsPanel />}
        </div>
      </aside>
    </>
  );
}
