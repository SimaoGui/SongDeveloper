import type { DrumId, Key } from "@songdev/core";

/** Áudio mono, de -1 a 1. */
export interface Recording { samples: Float32Array; sampleRate: number }

/** Um instante da voz. hz é null quando não há altura definida (silêncio, consoante, ruído). */
export interface PitchFrame { timeSec: number; hz: number | null; clarity: number; rms: number }

/** midi pode ser fracionário: guarda a desafinação real antes do ajuste ao tom. */
export interface DetectedNote { midi: number; hz: number; startSec: number; durationSec: number; confidence: number; level: number }
export interface DetectedHit { drum: DrumId; startSec: number; confidence: number; level: number }

/** Amostras da própria pessoa, para reconhecer melhor os sons que ela faz com a boca. */
export interface DrumProfile { version: 1; examples: { drum: DrumId; features: number[] }[] }

export interface AlignOptions {
  bpm: number;
  loopBeats: number;
  /** Posição do loop, em batidas, no instante da primeira amostra, já descontado o atraso do microfone. */
  startBeat: number;
  /** "loop": respeita a posição em que a pessoa cantou. "first-event": o primeiro som vira o tempo 0. */
  anchor: "loop" | "first-event";
  /**
   * A gravação começou na contagem: nada vem antes do tempo 0, e quem entrou adiantado conta como tempo 0.
   * Sem isto, o que cai antes do tempo 0 é o fim da volta anterior. Só vale com anchor "loop".
   */
  fromStart?: boolean | undefined;
  /** Tamanho da grade em batidas. 0.25 = semicolcheia. */
  grid: number;
  /** 0 mantém o tempo cantado; 1 cola na grade. */
  strength: number;
  /** Se presente, leva cada nota para o tom. */
  key?: Key | undefined;
}
