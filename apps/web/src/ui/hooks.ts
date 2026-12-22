import { useEffect, useRef, type RefObject } from "react";

/** Chama a função a cada quadro da tela, sem renderizar o React de novo. */
export function useFrame(callback: () => void): void {
  const latest = useRef(callback);
  useEffect(() => { latest.current = callback; });
  useEffect(() => {
    let id = requestAnimationFrame(function step() { latest.current(); id = requestAnimationFrame(step); });
    return () => cancelAnimationFrame(id);
  }, []);
}

/** O botão mais importante da barra de baixo. Muda com a tela. */
export const mainButton = (): HTMLElement | null => document.querySelector<HTMLElement>("[data-principal]");

/** Quando o que tinha o foco sai da tela, o foco vai para o botão principal, em vez de voltar ao começo da página. */
export function useFocusKeeper(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let last: Element | null = null;
    const remember = (event: FocusEvent) => { last = event.target as Element; };
    // Quem tirou o foco de propósito, clicando no vazio, não o recebe de volta depois.
    const forget = () => queueMicrotask(() => { if (last?.isConnected && document.activeElement === document.body) last = null; });
    // Só depois da troca de tela dá para saber quem ficou nela. Quem já escolheu outro lugar para o foco passa na frente.
    const observer = new MutationObserver(() => {
      if (!last || last.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
      last = null;
      mainButton()?.focus({ preventScroll: true });
    });
    addEventListener("focusin", remember);
    addEventListener("focusout", forget);
    observer.observe(ref.current!, { childList: true, subtree: true });
    return () => { removeEventListener("focusin", remember); removeEventListener("focusout", forget); observer.disconnect(); };
  }, [ref]);
}
