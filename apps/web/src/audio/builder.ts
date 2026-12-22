import type { DrumId } from "@songdev/core";

export interface NoteOn { midi: number; velocity: number; time: number; seconds: number }

export interface Voice {
  readonly start: number;
  readonly end: number;
  readonly drum?: DrumId;
  /** Corta a voz a partir de `at`, sem estalo. Serve também para notas agendadas que ainda não soaram. */
  kill(at: number): void;
}

export const loudness = (velocity: number) => velocity ** 1.5;

/** Junta as fontes de uma nota sob um único portão, que é o que permite calar a nota a qualquer momento. */
export class Builder {
  readonly gate: GainNode;
  readonly #sources: AudioScheduledSourceNode[] = [];
  constructor(readonly ctx: BaseAudioContext, out: AudioNode, readonly start: number) {
    this.gate = ctx.createGain();
    this.gate.connect(out);
  }

  run(source: AudioScheduledSourceNode, end: number): void {
    source.start(this.start);
    source.stop(end);
    this.#sources.push(source);
  }

  osc(type: OscillatorType | PeriodicWave, hz: number, end: number, detune = 0): OscillatorNode {
    const osc = this.ctx.createOscillator();
    if (type instanceof PeriodicWave) osc.setPeriodicWave(type); else osc.type = type;
    osc.frequency.value = hz;
    osc.detune.value = detune;
    this.run(osc, end);
    return osc;
  }

  gain(value: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.value = value;
    return g;
  }

  filter(type: BiquadFilterType, hz: number, q = 0.7, gain = 0): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = Math.min(hz, this.ctx.sampleRate * 0.45);
    f.Q.value = q;
    f.gain.value = gain;
    return f;
  }

  finish(end: number, drum?: DrumId): Voice {
    const { gate, start } = this;
    const sources = this.#sources;
    const last = sources[0];
    if (last) last.onended = () => gate.disconnect();
    return {
      start, end, ...(drum ? { drum } : {}),
      kill: (at) => {
        gate.gain.setTargetAtTime(0, at, 0.006);
        for (const source of sources) source.stop(at + 0.05);
      },
    };
  }
}

export interface Envelope { attack: number; decay: number; sustain: number; release: number }

/** Ataque linear, queda e sustentação; a soltura parte do valor em que a nota estiver. */
export function shape(param: AudioParam, n: NoteOn, peak: number, e: Envelope): number {
  const attack = Math.min(e.attack, n.seconds);
  const release = n.time + n.seconds;
  param.setValueAtTime(0, n.time);
  param.linearRampToValueAtTime(peak * (attack / e.attack), n.time + attack);
  if (n.seconds > e.attack) param.setTargetAtTime(peak * e.sustain, n.time + attack, e.decay);
  param.setTargetAtTime(0, release, e.release);
  return release + e.release * 7;
}

export function vibrato(b: Builder, targets: OscillatorNode[], n: NoteOn, end: number, hz: number, cents: number, delay: number): void {
  if (n.seconds < delay) return;
  const lfo = b.osc("sine", hz, end);
  const depth = b.gain(0);
  depth.gain.setValueAtTime(0, n.time + delay);
  depth.gain.linearRampToValueAtTime(cents, n.time + delay + 0.35);
  lfo.connect(depth);
  for (const osc of targets) depth.connect(osc.detune);
}
