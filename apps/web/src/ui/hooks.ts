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

/** Medida de um canvas em pixels de CSS. O tamanho só vale quando o quadro é desenhado: mudá-lo antes deixaria um quadro em branco. */
export function useCanvasSize(ref: RefObject<HTMLCanvasElement | null>): RefObject<{ width: number; height: number }> {
  const size = useRef({ width: 0, height: 0 });
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => { size.current = { width: canvas.clientWidth, height: canvas.clientHeight }; });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/** Prepara o canvas para um quadro nítido, em medidas de CSS. */
export function prepareCanvas(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, { width, height }: { width: number; height: number }): void {
  const scale = Math.min(3, window.devicePixelRatio || 1);
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  context.setTransform(scale, 0, 0, scale, 0, 0);
}

/** Se o elemento sai da tela com o foco dentro, o foco vai para o lugar indicado, em vez de voltar ao começo da página. */
export function useFocusHandoff(ref: RefObject<HTMLElement | null>, next: (leaving: HTMLElement) => HTMLElement | null): void {
  const latest = useRef(next);
  useLayoutEffect(() => { latest.current = next; });
  useLayoutEffect(() => {
    const element = ref.current;
    return () => { if (element?.contains(document.activeElement)) latest.current(element)?.focus({ preventScroll: true }); };
  }, [ref]);
}

export const reducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;
