import { MASTER_LATENCY } from "./effects.ts";
import type { Click } from "./timeline.ts";

/** Cliques fora da música: não passam pela mesa e não saem na exportação. */
export class Metronome {
  readonly #out: GainNode;
  #live: { osc: OscillatorNode; until: number }[] = [];
  constructor(readonly ctx: BaseAudioContext, out: AudioNode) {
    this.#out = ctx.createGain();
    this.#out.gain.value = 0.3;
    this.#out.connect(out);
  }

  click({ time, accent }: Pick<Click, "time" | "accent">): void {
    const at = time + MASTER_LATENCY; // a música sai da mesa com esse atraso
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = accent ? 1760 : 1175;
    amp.gain.setValueAtTime(accent ? 1 : 0.6, at);
    amp.gain.exponentialRampToValueAtTime(0.001, at + 0.045);
    osc.connect(amp).connect(this.#out);
    osc.start(at);
    osc.stop(at + 0.05);
    this.#live = [...this.#live.filter((c) => c.until > this.ctx.currentTime), { osc, until: at + 0.05 }];
  }

  silence(): void {
    for (const { osc } of this.#live) osc.stop();
    this.#live = [];
  }

  disconnect(): void { this.#out.disconnect(); }
}
