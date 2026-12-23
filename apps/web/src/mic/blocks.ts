import type { Recording } from "@songdev/listen";

/** Pedaço de áudio com o número do quadro da primeira amostra no relógio do AudioContext. */
export interface Block { frame: number; samples: Float32Array }

/**
 * Monta a gravação de `from` (inclusive) até `to` (exclusive).
 * Cada pedaço vai para a sua posição exata; o que faltar fica em silêncio, sem deslocar o resto.
 */
export function assemble(blocks: readonly Block[], from: number, to: number, sampleRate: number): Recording {
  const samples = new Float32Array(Math.max(0, Math.round(to) - Math.round(from)));
  const origin = Math.round(from);
  for (const block of blocks) {
    const at = block.frame - origin;
    const skip = Math.max(0, -at);
    const room = samples.length - Math.max(0, at);
    if (skip >= block.samples.length || room <= 0) continue;
    samples.set(block.samples.subarray(skip, Math.min(block.samples.length, skip + room)), Math.max(0, at));
  }
  return { samples, sampleRate };
}

/** O mesmo que `assemble`, enquanto a gravação acontece: o que vem a partir de `from`, em sequência e sem buracos. */
export class Sequence {
  #next: number;
  constructor(from: number) { this.#next = Math.round(from); }
  /** O som novo que este pedaço traz, ou null se ele é todo anterior ao começo. */
  add({ frame, samples }: Block): Float32Array<ArrayBuffer> | null {
    const skip = Math.max(0, this.#next - frame), hole = Math.max(0, frame - this.#next);
    if (skip >= samples.length) return null;
    const added = new Float32Array(hole + samples.length - skip);
    added.set(samples.subarray(skip), hole);
    this.#next = frame + samples.length;
    return added;
  }
}

/** Janela móvel com as amostras mais recentes, para medir a altura ao vivo. */
export class SlidingWindow {
  readonly #data: Float32Array;
  #filled = 0;
  constructor(readonly size: number) { this.#data = new Float32Array(size); }
  push(samples: Float32Array): Float32Array | null {
    if (samples.length >= this.size) this.#data.set(samples.subarray(samples.length - this.size));
    else {
      this.#data.copyWithin(0, samples.length);
      this.#data.set(samples, this.size - samples.length);
    }
    this.#filled = Math.min(this.size, this.#filled + samples.length);
    return this.#filled === this.size ? this.#data : null;
  }
}
