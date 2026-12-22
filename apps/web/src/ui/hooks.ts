import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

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

/** Se o elemento sai da tela com o foco dentro, o foco vai para o lugar indicado, em vez de voltar ao começo da página. */
export function useFocusHandoff(ref: RefObject<HTMLElement | null>, next: () => HTMLElement | null = mainButton): void {
  const latest = useRef(next);
  useLayoutEffect(() => { latest.current = next; });
  useLayoutEffect(() => {
    const element = ref.current;
    return () => {
      // Só depois da troca de tela dá para saber quem ficou nela.
      if (element?.contains(document.activeElement)) queueMicrotask(() => { if (!element!.isConnected) latest.current()?.focus({ preventScroll: true }); });
    };
  }, [ref]);
}
