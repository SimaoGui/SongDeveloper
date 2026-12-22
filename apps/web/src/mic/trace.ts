import { hzToMidi } from "@songdev/core";

/** Um instante da voz na linha do tempo do loop. */
export interface TracePoint { beat: number; pass: number; midi: number | null; level: number }

/** O rastro muda 50 vezes por segundo, por isso fica fora do React; a tela o lê a cada quadro. */
export class VoiceTrace {
  points: TracePoint[] = [];
  hz: number | null = null;
  level = 0;
  #recent: number[] = [];
  #silent = 0;

  clear(): void { this.points = []; this.hz = null; this.level = 0; this.#recent = []; this.#silent = 0; }

  /** Volume de 0 a 1, em uma escala que acompanha melhor o ouvido. */
  hear(rms: number): number { return (this.level = Math.min(1, Math.sqrt(rms) * 2.2)); }

  push(beat: number, pass: number, hz: number | null, rms: number): void {
    const level = this.hear(rms);
    if (hz === null) {
      // O número fica na tela por um instante depois da nota, para dar tempo de ler.
      if (++this.#silent > 14) { this.hz = null; this.#recent = []; }
    } else {
      if (this.#silent > 3) this.#recent = [];
      this.#silent = 0;
      this.#recent = [...this.#recent, hz].slice(-3);
      this.hz = this.#recent.toSorted((a, b) => a - b)[Math.floor(this.#recent.length / 2)]!;
    }
    this.points.push({ beat, pass, midi: hz === null ? null : hzToMidi(hz), level });
    if (this.points.length > 6000) this.points = this.points.slice(-5000);
  }
}

export const voiceTrace = new VoiceTrace();
