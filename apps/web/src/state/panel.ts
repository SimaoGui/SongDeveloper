import { create } from "zustand";
import { pickLaneNote } from "./note-edit.ts";
import { select, useStudio } from "./studio.ts";
import { useVoice } from "./voice-state.ts";

export type PanelName = "som" | "secao" | "pedidos" | "musica" | "ajustes";

/** Um painel por vez. O do som mostra a parte escolhida (`selected`); o da seção, a que foi aberta (`section`). */
export const usePanel = create<{ panel: PanelName | null; section: string | null }>(() => ({ panel: null, section: null }));
export const closePanel = (): void => usePanel.setState({ panel: null });

export function togglePanel(panel: PanelName): void {
  pickLaneNote(null);
  usePanel.setState((now) => ({ panel: now.panel === panel ? null : panel }));
}

/** Abre o som da parte. Ela também passa a ser "ela" nos pedidos. */
export function toggleSound(partId: string): void {
  const showing = usePanel.getState().panel === "som" && useStudio.getState().selected === partId;
  pickLaneNote(null);
  select(partId);
  usePanel.setState({ panel: showing ? null : "som" });
}

export const openSection = (section: string): void => usePanel.setState({ panel: "secao", section });
/** Abre a seção para mudar o nome, o tamanho e quem toca nela. */
export function toggleSection(id: string): void {
  const { panel, section } = usePanel.getState();
  pickLaneNote(null);
  if (panel === "secao" && section === id) closePanel(); else openSection(id);
}

// A parte ou a seção aberta foi apagada, por aqui ou por um pedido.
useStudio.subscribe(({ selected, song }) => {
  const { panel, section } = usePanel.getState();
  if ((selected === null && panel === "som") || (panel === "secao" && !song.sections?.some((s) => s.id === section))) closePanel();
});
// Cantar ocupa a tela inteira.
useVoice.subscribe(({ step }, before) => {
  if (step === before.step || step !== "opening-song") return;
  pickLaneNote(null);
  closePanel();
});

/** Vozes que a pessoa escondeu. Vale só nesta visita. */
export const useHiddenVoices = create<{ hidden: ReadonlySet<string> }>(() => ({ hidden: new Set() }));
// Uma parte nova pode ganhar o identificador de uma que saiu, e a voz dela aparece.
useStudio.subscribe(({ song }, before) => {
  const { hidden } = useHiddenVoices.getState();
  if (song === before.song || hidden.size === 0) return;
  const left = [...hidden].filter((id) => song.parts.some((p) => p.id === id));
  if (left.length < hidden.size) useHiddenVoices.setState({ hidden: new Set(left) });
});
export function toggleVoice(partId: string): void {
  useHiddenVoices.setState(({ hidden }) => {
    const next = new Set(hidden);
    if (!next.delete(partId)) next.add(partId);
    return { hidden: next };
  });
}
