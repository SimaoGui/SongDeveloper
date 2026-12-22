import { create } from "zustand";
import { pickLaneNote } from "./note-edit.ts";
import { select, useStudio } from "./studio.ts";
import { useVoice } from "./voice-state.ts";

export type PanelName = "som" | "pedidos" | "musica" | "ajustes";

/** Um painel por vez. O do som mostra a parte escolhida (`selected`). */
export const usePanel = create<{ panel: PanelName | null }>(() => ({ panel: null }));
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

// A parte aberta foi apagada, por aqui ou por um pedido.
useStudio.subscribe(({ selected }) => { if (selected === null && usePanel.getState().panel === "som") closePanel(); });
// Cantar, falar e conferir ocupam a tela inteira. A medida do atraso acontece dentro dos Ajustes.
useVoice.subscribe(({ step }, before) => {
  if (step === before.step || step === "idle" || step === "measuring" || step === "sending") return;
  pickLaneNote(null);
  closePanel();
});

/** Vozes que a pessoa escondeu. Vale só nesta visita. */
export const useHiddenVoices = create<{ hidden: ReadonlySet<string> }>(() => ({ hidden: new Set() }));
export function toggleVoice(partId: string): void {
  useHiddenVoices.setState(({ hidden }) => {
    const next = new Set(hidden);
    if (!next.delete(partId)) next.add(partId);
    return { hidden: next };
  });
}
