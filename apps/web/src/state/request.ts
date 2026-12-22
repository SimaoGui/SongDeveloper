import type { TurnResponse } from "@songdev/core";
import type { SingMode } from "../mic/analyse.ts";
import { useSettings } from "./settings.ts";
import { askTurn, type Ask } from "./studio.ts";
import { discardTake } from "./take.ts";
import { isEmptyCapture, useVoice } from "./voice-state.ts";

const usedCapture = ({ actions }: TurnResponse) =>
  actions.some((a) => a.ok && (a.args as { events_from?: string } | null)?.events_from === "captured");

/** O que a pessoa ia cantar antes de um pedido escolher por ela. */
let modeBefore: SingMode | null = null;

/** Toda conversa passa por aqui: escrita, falada, com ou sem canto. */
export async function ask(request: Ask): Promise<boolean> {
  const { take } = useVoice.getState();
  const capture = take && !isEmptyCapture(take.capture) ? take.capture : undefined;
  const response = await askTurn(request, capture);
  if (!response) return false;
  const used = capture !== undefined && usedCapture(response);
  if (response.needsCapture) {
    modeBefore ??= useSettings.getState().singMode;
    useVoice.setState({ request });
    useSettings.setState({ singMode: response.needsCapture === "beat" ? "batida" : "melodia" });
  } else if (used || request === useVoice.getState().request) {
    // Outros pedidos no meio do caminho não apagam o que ainda espera o canto.
    useVoice.setState({ request: null });
    modeBefore = null;
  }
  if (used) discardTake(true);
  return true;
}

export function cancelRequest(): void {
  useVoice.setState({ request: null });
  if (modeBefore) useSettings.setState({ singMode: modeBefore });
  modeBefore = null;
}
