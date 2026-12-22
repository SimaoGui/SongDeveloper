import { useEffect } from "react";
import { cancelVoice, pressTalk, releaseTalk, useVoice } from "../state/voice.ts";

const TYPES = "input:not([type=range]), textarea, select, [contenteditable]";
const PRESSES = "button, a[href], summary, input[type=range]";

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
      if (target?.closest(TYPES) || target?.closest("dialog")) return;
      if (byKeyboard && target?.closest(PRESSES)) return;
      event.preventDefault();
      if (event.repeat || talking) return;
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
