import { clamp, finiteSamples } from "./dsp.ts";
import type { DetectedNote, Recording } from "./types.ts";

/** O que o app usa do RNNoise compilado para WebAssembly (pacote simple-rnnoise-wasm). */
export interface Rnnoise {
  readonly memory: WebAssembly.Memory;
  newState(): number;
  deleteState(state: number): void;
  getInput(state: number): number;
  /** Limpa `count` amostras já escritas na entrada e devolve onde ficou o resultado. */
  pipe(state: number, count: number): number;
  /** Chance de haver voz no último quadro, de 0 a 1. */
  getVadProb(state: number): number;
}

/** Abre o arquivo rnnoise.wasm, venha ele da rede ou do disco. */
export async function openRnnoise(wasm: BufferSource): Promise<Rnnoise> {
  const { instance } = await WebAssembly.instantiate(wasm);
  const exports = instance.exports as unknown as Rnnoise & { _initialize?(): void };
  exports._initialize?.();
  return exports;
}

/** O RNNoise só trabalha em 48 kHz, em quadros de 10 ms, e devolve cada quadro 10 ms depois. */
export const CLEAN_RATE = 48_000;
const FRAME = 480;

/** Amostras de cada lado usadas para calcular uma amostra em outra taxa. */
const REACH = 16;
/** Mais que o atraso do filtro e da mudança de taxa somados. */
const FLUSH_SEC = 0.05;

/** Muda a taxa de amostragem aos pedaços. A amostra n da saída é o instante n / `to` da entrada. */
class Resampler {
  readonly #step: number;
  readonly #sharpness: number;
  readonly #reach: number;
  /** Fim do que já chegou, com silêncio antes da primeira amostra. */
  #tail: Float32Array;
  /** Posição, em amostras da entrada, da primeira de `tail`. */
  #start: number;
  #made = 0;

  constructor(from: number, to: number) {
    this.#step = from / to;
    this.#sharpness = Math.min(1, to / from);
    this.#reach = Math.ceil(REACH / this.#sharpness);
    this.#tail = new Float32Array(this.#reach);
    this.#start = -this.#reach;
  }

  push(samples: Float32Array): Float32Array {
    if (this.#step === 1) return samples;
    const data = new Float32Array(this.#tail.length + samples.length);
    data.set(this.#tail);
    data.set(samples, this.#tail.length);
    const end = this.#start + data.length;
    const count = Math.max(0, Math.ceil((end - this.#reach) / this.#step) - this.#made);
    const output = new Float32Array(count);
    for (let i = 0; i < count; i++) output[i] = this.#at(data, (this.#made + i) * this.#step - this.#start);
    this.#made += count;
    const used = Math.max(0, Math.floor(this.#made * this.#step) - this.#reach - this.#start);
    this.#tail = data.slice(used);
    this.#start += used;
    return output;
  }

  /** Interpola com um sinc suavizado: acima de metade da taxa menor não passa nada, para o agudo não virar grave. */
  #at(data: Float32Array, position: number): number {
    const center = Math.floor(position);
    let sum = 0;
    for (let i = Math.max(0, center - this.#reach + 1); i <= center + this.#reach && i < data.length; i++) {
      const distance = position - i, x = Math.PI * distance * this.#sharpness;
      const sinc = Math.abs(x) < 1e-6 ? 1 : Math.sin(x) / x;
      sum += data[i]! * sinc * (0.5 + 0.5 * Math.cos((Math.PI * distance) / this.#reach));
    }
    return sum * this.#sharpness;
  }
}

/**
 * Tira o ruído do microfone aos pedaços. O que sai está em 48 kHz e no tempo certo:
 * a amostra n é o instante n / 48000 do que entrou, e chega uns 20 ms depois.
 */
export class NoiseFilter {
  readonly #resampler: Resampler;
  readonly #state: number;
  #waiting = new Float32Array(0);
  /** O primeiro quadro que o RNNoise devolve é só o atraso dele. */
  #warm = false;

  constructor(readonly rnnoise: Rnnoise, sampleRate: number) {
    this.#resampler = new Resampler(sampleRate, CLEAN_RATE);
    this.#state = rnnoise.newState();
  }

  push(samples: Float32Array): { samples: Float32Array; voice: Float32Array } {
    const added = this.#resampler.push(finiteSamples(samples));
    const input = new Float32Array(this.#waiting.length + added.length);
    input.set(this.#waiting);
    input.set(added, this.#waiting.length);
    const frames = Math.floor(input.length / FRAME);
    this.#waiting = input.slice(frames * FRAME);
    const skipped = this.#warm || frames === 0 ? 0 : 1;
    const output = new Float32Array((frames - skipped) * FRAME), voice = new Float32Array(frames - skipped);
    for (let k = 0; k < frames; k++) {
      // A memória pode crescer e trocar de lugar, por isso é lida de novo a cada quadro.
      new Float32Array(this.rnnoise.memory.buffer, this.rnnoise.getInput(this.#state), FRAME).set(input.subarray(k * FRAME, (k + 1) * FRAME));
      const at = this.rnnoise.pipe(this.#state, FRAME);
      if (k < skipped) continue;
      if (at) output.set(new Float32Array(this.rnnoise.memory.buffer, at, FRAME), (k - skipped) * FRAME);
      voice[k - skipped] = this.rnnoise.getVadProb(this.#state);
    }
    if (frames > 0) this.#warm = true;
    return { samples: output, voice };
  }

  close(): void { this.rnnoise.deleteState(this.#state); }
}

export interface CleanRecording {
  recording: Recording;
  /** Chance de haver voz a cada 10 ms. */
  voice: Float32Array;
}

export function removeNoise(rnnoise: Rnnoise, { samples, sampleRate }: Recording): CleanRecording {
  const length = Math.round((samples.length / sampleRate) * CLEAN_RATE);
  const filter = new NoiseFilter(rnnoise, sampleRate);
  try {
    // O silêncio no fim empurra para fora o que ainda estava no filtro.
    const input = new Float32Array(samples.length + Math.ceil(sampleRate * FLUSH_SEC));
    input.set(samples);
    const clean = filter.push(input);
    return { recording: { samples: clean.samples.slice(0, length), sampleRate: CLEAN_RATE }, voice: clean.voice.slice(0, Math.ceil(length / FRAME)) };
  } finally { filter.close(); }
}

/** Pesos de uma regressão logística sobre notas de canto misturado com ruído, umas cantadas e outras inventadas pelo ruído. */
const VOICE_WEIGHTS = { confidence: 8.73, length: 1.17, voice: 1.83, base: -8.83 };
/** Abaixo disto a nota é mais provavelmente ruído. Tira 1 em cada 100 notas cantadas. */
const LEAST_NOTE = -0.5;
/** Todo canto medido tinha uma nota melhor que esta; das gravações só de ruído, uma em cada cinco. */
const LEAST_BEST_NOTE = 1.8;

/** Tira as notas que o ruído inventou. Se nenhuma delas é claramente voz, ninguém cantou e não sobra nada. */
export function onlySung(notes: readonly DetectedNote[], voice: Float32Array): DetectedNote[] {
  const scores = notes.map((note) => {
    const inside = voice.subarray(Math.round(note.startSec * 100), Math.round((note.startSec + note.durationSec) * 100) + 1);
    const heard = inside.length > 0 ? inside.reduce((sum, v) => sum + v, 0) / inside.length : 0;
    const w = VOICE_WEIGHTS;
    return w.confidence * note.confidence + w.length * Math.log2(clamp(note.durationSec, 0.01, 0.4) / 0.1) + w.voice * heard + w.base;
  });
  return Math.max(...scores) < LEAST_BEST_NOTE ? [] : notes.filter((_, i) => scores[i]! >= LEAST_NOTE);
}
