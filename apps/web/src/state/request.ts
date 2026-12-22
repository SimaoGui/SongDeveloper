import type { TurnResponse } from "@songdev/core";
import { useSettings } from "./settings.ts";
import { askTurn, type Ask } from "./studio.ts";
import { discardTake } from "./take.ts";
import { isEmptyCapture, useVoice } from "./voice-state.ts";

const usedCapture = ({ actions }: TurnResponse) =>
  actions.some((a) => a.ok && (a.args as { events_from?: string } | null)?.events_from === "captured");

/** Toda conversa passa por aqui: escrita, falada, com ou sem canto. */
export async function ask(request: Ask): Promise<boolean> {
  const { take } = useVoice.getState();
  const capture = take && !isEmptyCapture(take.capture) ? take.capture : undefined;
  const response = await askTurn(request, capture);
  if (!response) return false;
  const used = capture !== undefined && usedCapture(response);
  if (response.needsCapture) {
    useVoice.setState({ request });
    useSettings.setState({ singMode: response.needsCapture === "beat" ? "batida" : "melodia" });
  } else if (used || request === useVoice.getState().request) {
    // Outros pedidos no meio do caminho não apagam o que ainda espera o canto.
    useVoice.setState({ request: null });
  }
  if (used) discardTake(true);
  return true;
}

export const cancelRequest = (): void => useVoice.setState({ request: null });
