import { CLEAN_RATE, NoiseFilter, openRnnoise, type Rnnoise } from "@songdev/listen";
import wasmUrl from "simple-rnnoise-wasm/rnnoise.wasm?url";
import type { Block } from "./blocks.ts";

let loading: Promise<Rnnoise | null> | null = null;

/** Abre o supressor de ruído. Se ele não abrir, devolve null e o app segue com o som como veio do microfone. */
export function loadRnnoise(): Promise<Rnnoise | null> {
  loading ??= open().catch((error: unknown) => {
    console.warn("supressor de ruído", error);
    loading = null;
    return null;
  });
  return loading;
}

async function open(): Promise<Rnnoise> {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return openRnnoise(await response.arrayBuffer());
}

/** Um pedaço do microfone pronto para medir. `endSec` é o fim dele no relógio do AudioContext, e `voice`, a chance de haver voz. */
export interface HeardBlock { samples: Float32Array; sampleRate: number; endSec: number; voice: number }

export const rawBlock = ({ frame, samples }: Block, sampleRate: number): HeardBlock => ({ samples, sampleRate, endSec: (frame + samples.length) / sampleRate, voice: 1 });

/** Limpa o microfone enquanto a pessoa canta. */
export class LiveCleaner {
  #filter: NoiseFilter | null = null;
  #startSec = 0;
  #nextFrame = 0;
  #made = 0;
  constructor(readonly rnnoise: Rnnoise, readonly sampleRate: number) {}

  /** Devolve o que ficou pronto com este pedaço, ou null se ainda falta som. */
  push({ frame, samples }: Block): HeardBlock | null {
    // Um pedaço perdido deslocaria tudo o que vem depois: o filtro recomeça dali.
    if (!this.#filter || frame !== this.#nextFrame) {
      this.close();
      this.#filter = new NoiseFilter(this.rnnoise, this.sampleRate);
      this.#startSec = frame / this.sampleRate;
      this.#made = 0;
    }
    this.#nextFrame = frame + samples.length;
    const clean = this.#filter.push(samples);
    if (clean.samples.length === 0) return null;
    this.#made += clean.samples.length;
    return {
      samples: clean.samples, sampleRate: CLEAN_RATE, endSec: this.#startSec + this.#made / CLEAN_RATE,
      voice: clean.voice.reduce((sum, v) => sum + v, 0) / clean.voice.length,
    };
  }

  close(): void { this.#filter?.close(); this.#filter = null; }
}
