/** Retângulo de uma nota na tela, em pixels. */
export interface NoteBox { left: number; right: number; top: number; bottom: number }

/** Uma nota curta tem poucos pixels. Vale a mais próxima do dedo, até esta distância. */
const REACH = 26;

const gap = (at: number, from: number, to: number) => Math.max(from - at, 0, at - to);

/** Nota que a pessoa quis tocar, ou null se o clique foi longe de todas. */
export function nearestNote(boxes: readonly NoteBox[], x: number, y: number): number | null {
  let best: number | null = null, bestDistance = REACH;
  boxes.forEach((box, i) => {
    const distance = Math.hypot(gap(x, box.left, box.right), gap(y, box.top, box.bottom));
    if (distance < bestDistance) { best = i; bestDistance = distance; }
  });
  return best;
}
