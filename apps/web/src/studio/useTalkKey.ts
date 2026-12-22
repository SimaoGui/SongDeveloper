import { useEffect } from "react";
import { needsKey } from "../state/studio.ts";
import { cancelVoice, finishTalking, pressTalk, releaseTalk } from "../state/voice.ts";
import { useVoice } from "../state/voice-state.ts";

const TYPES = "input:not([type=range], [type=radio], [type=checkbox]), textarea, [contenteditable]";
const PRESSES = "button, a[href], summary, select, input";

/** Em campo de texto o Espaço escreve. Mas uma caixa vazia não começa com espaço: logo depois de enviar um pedido, ele fala. */
const writes = (field: Element | null | undefined): boolean =>
  Boolean(field) && !(field instanceof HTMLInputElement && field.id === "pedido" && field.value === "" && !needsKey());

/**
 * Segurar Espaço fala, em qualquer lugar da tela.
 * Quem navega por teclado mantém o Espaço normal nos botões; quem clicou com o mouse não fica preso no botão clicado.
 */
export function useTalkKey(): void {
  useEffect(() => {
    let byKeyboard = false;
    let talking = false;
    const pointer = () => { byKeyboard = false; };
    const down = (event: KeyboardEvent) => {
      if (event.key === "Tab") byKeyboard = true;
      if (event.key === "Escape" && useVoice.getState().step !== "idle") { talking = false; cancelVoice(); return; }
      if (event.code !== "Space" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const target = event.target as Element | null;
      const field = target?.closest(TYPES);
      if (writes(field) || target?.closest("dialog")) return;
      if (byKeyboard && !field && target?.closest(PRESSES)) return;
      event.preventDefault();
      if (event.repeat || talking) return;
      // A fala ficou ligada com um toque curto: o próximo envia.
      if (useVoice.getState().locked) { void finishTalking(); return; }
      talking = true;
      void pressTalk();
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== "Space" || !talking) return;
      event.preventDefault();
      talking = false;
      releaseTalk();
    };
    // Trocar de janela no meio da fala perderia o "soltar".
    const blur = () => { if (talking) { talking = false; cancelVoice(); } };
    addEventListener("pointerdown", pointer, true);
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    addEventListener("blur", blur);
    return () => {
      removeEventListener("pointerdown", pointer, true);
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
      removeEventListener("blur", blur);
    };
  }, []);
}
