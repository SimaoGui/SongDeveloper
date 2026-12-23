import { Growing } from "./dsp.ts";
import { CLEAN_RATE, NoiseFilter, onlySung, type CleanPiece, type Rnnoise } from "./noise.ts";
import { notesFromPitch } from "./notes.ts";
import { PitchTracker } from "./pitch.ts";
import type { DetectedNote, PitchFrame, Recording } from "./types.ts";

/** O que saiu da boca em uma gravação. */
export interface Listened {
  notes: DetectedNote[];
  /** O som que foi medido: sem ruído, se havia supressor. */
  recording: Recording;
  frames: PitchFrame[];
  /** Chance de haver voz a cada 10 ms. Só existe com o supressor. */
  voice: Float32Array | null;
}

/**
 * Ouve um canto aos pedaços: tira o ruído e mede a altura enquanto a pessoa ainda canta.
 * O tamanho dos pedaços não muda o resultado.
 */
export class Ear {
  #filter: NoiseFilter | null;
  readonly #tracker: PitchTracker;
  readonly #sound = new Growing();
  readonly #voice = new Growing();

  constructor(readonly sampleRate: number, rnnoise: Rnnoise | null) {
    this.#filter = rnnoise && new NoiseFilter(rnnoise, sampleRate);
    this.#tracker = new PitchTracker(rnnoise ? CLEAN_RATE : sampleRate);
  }

  push(samples: Float32Array): void {
    this.#hear(samples);
    this.#tracker.advance();
  }

  /** Ouve o que faltava e separa as notas. Depois disto, este ouvido não serve mais. */
  finish(rest: Float32Array = new Float32Array(0)): Listened {
    this.#hear(rest);
    const voice = this.#filter && this.#voice;
    if (this.#filter) this.#keep(this.#filter.finish());
    this.close();
    const recording = { samples: this.#sound.all.slice(), sampleRate: this.#tracker.sampleRate };
    const frames = this.#tracker.finish(), found = notesFromPitch(recording, frames);
    return { recording, frames, voice: voice && voice.all.slice(), notes: voice ? onlySung(found, voice.all) : found };
  }

  close(): void { this.#filter?.close(); this.#filter = null; }

  #hear(samples: Float32Array): void { this.#keep(this.#filter ? this.#filter.push(samples) : { samples }); }
  #keep({ samples, voice }: { samples: Float32Array; voice?: CleanPiece["voice"] }): void {
    this.#sound.push(samples);
    this.#tracker.add(samples);
    if (voice) this.#voice.push(voice);
  }
}
