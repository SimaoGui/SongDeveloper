import { midiToHz, type DrumId, type InstrumentId } from "@songdev/core";
import { soundBuffer, type Sound, type ToneId } from "./tones.ts";

export interface NoteOn { midi: number; velocity: number; time: number; seconds: number }

export interface Voice {
  readonly start: number;
  readonly end: number;
  readonly drum?: DrumId;
  /** Corta a voz a partir de `at`, sem estalo. Serve também para notas agendadas que ainda não soaram. */
  kill(at: number): void;
}

/** Equilíbrio medido no navegador: cada instrumento soa parecido no mesmo volume. */
const TRIM: Record<InstrumentId, number> = {
  piano: 0.72, electric_piano: 0.27, organ: 0.22, pluck: 0.8, synth_lead: 0.15, synth_pad: 0.105, strings: 0.12,
  bass_synth: 0.19, bass_electric: 0.5, drum_kit: 0.86,
};
const DRUM_LEVEL: Record<DrumId, number> = { kick: 1, snare: 0.74, hihat_closed: 0.46, hihat_open: 0.38, clap: 0.75, tom: 0.8 };

const loudness = (velocity: number) => velocity ** 1.5;

/** Junta as fontes de uma nota sob um único portão, que é o que permite calar a nota a qualquer momento. */
class Builder {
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

  filter(type: BiquadFilterType, hz: number, q = 0.7): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = Math.min(hz, this.ctx.sampleRate * 0.45);
    f.Q.value = q;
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

interface Envelope { attack: number; decay: number; sustain: number; release: number }

/** Ataque linear, queda e sustentação; a soltura parte do valor em que a nota estiver. */
function shape(param: AudioParam, n: NoteOn, peak: number, e: Envelope): number {
  const attack = Math.min(e.attack, n.seconds);
  const release = n.time + n.seconds;
  param.setValueAtTime(0, n.time);
  param.linearRampToValueAtTime(peak * (attack / e.attack), n.time + attack);
  if (n.seconds > e.attack) param.setTargetAtTime(peak * e.sustain, n.time + attack, e.decay);
  param.setTargetAtTime(0, release, e.release);
  return release + e.release * 7;
}

/** Cordas percutidas e dedilhadas: o som pronto decai sozinho, e o abafador entra quando a nota acaba. */
function struck(tone: ToneId, damper: number): (b: Builder, n: NoteOn, trim: number) => Voice {
  return (b, n, trim) => {
    const source = b.ctx.createBufferSource();
    source.buffer = soundBuffer({ tone, midi: n.midi, rate: b.ctx.sampleRate });
    const end = Math.min(n.time + source.buffer.duration, n.time + n.seconds + damper * 7);
    const amp = b.gain(trim * loudness(n.velocity));
    amp.gain.setTargetAtTime(0, n.time + n.seconds, damper);
    const tilt = b.filter("lowpass", 900 + midiToHz(n.midi) * 2 + 11_000 * n.velocity ** 2.2, 0.5);
    source.connect(tilt).connect(amp).connect(b.gate);
    b.run(source, end);
    return b.finish(end);
  };
}

function vibrato(b: Builder, targets: OscillatorNode[], n: NoteOn, end: number, hz: number, cents: number, delay: number): void {
  if (n.seconds < delay) return;
  const lfo = b.osc("sine", hz, end);
  const depth = b.gain(0);
  depth.gain.setValueAtTime(0, n.time + delay);
  depth.gain.linearRampToValueAtTime(cents, n.time + delay + 0.35);
  lfo.connect(depth);
  for (const osc of targets) depth.connect(osc.detune);
}

/** Registros do órgão sobre a oitava de baixo: 16', 8', 5⅓', 4', 2⅔', 2', 1⅓'. */
const drawbars = new WeakMap<BaseAudioContext, PeriodicWave>();
function organWave(ctx: BaseAudioContext): PeriodicWave {
  let wave = drawbars.get(ctx);
  if (!wave) {
    const imag = new Float32Array(17);
    for (const [harmonic, level] of [[1, 0.55], [2, 1], [3, 0.42], [4, 0.62], [6, 0.3], [8, 0.26], [12, 0.12], [16, 0.08]] as const) imag[harmonic] = level;
    wave = ctx.createPeriodicWave(new Float32Array(17), imag);
    drawbars.set(ctx, wave);
  }
  return wave;
}

function organ(b: Builder, n: NoteOn, trim: number): Voice {
  const amp = b.gain(0);
  const end = shape(amp.gain, n, trim * (0.55 + 0.45 * n.velocity), { attack: 0.006, decay: 0.05, sustain: 0.88, release: 0.03 });
  const osc = b.osc(organWave(b.ctx), midiToHz(n.midi) / 2, end);
  // Caixa giratória: um pouco de altura e de volume balançando juntos.
  const rotor = b.osc("sine", 5.9, end);
  const pitch = b.gain(5);
  const level = b.gain(trim * 0.09);
  rotor.connect(pitch).connect(osc.detune);
  rotor.connect(level).connect(amp.gain);
  // O balanço soma ao volume e não pode sobrar depois da soltura.
  const lid = b.gain(1);
  lid.gain.setTargetAtTime(0, n.time + n.seconds, 0.025);
  osc.connect(b.filter("lowpass", 5200)).connect(amp).connect(lid).connect(b.gate);
  return b.finish(end);
}

function lead(b: Builder, n: NoteOn, trim: number): Voice {
  const hz = midiToHz(n.midi);
  const amp = b.gain(0);
  const end = shape(amp.gain, n, trim * loudness(n.velocity) * 1.2, { attack: 0.008, decay: 0.18, sustain: 0.72, release: 0.07 });
  const filter = b.filter("lowpass", hz * 2, 2.2);
  const open = Math.min(9000, hz * 5 + 2600 * n.velocity);
  filter.frequency.setValueAtTime(open, n.time);
  filter.frequency.setTargetAtTime(Math.min(7000, hz * 3 + 700), n.time + 0.01, 0.16);
  const oscs = [b.osc("sawtooth", hz, end, -7), b.osc("sawtooth", hz, end, 7), b.osc("square", hz / 2, end)];
  const sub = b.gain(0.35);
  oscs[0]!.connect(filter); oscs[1]!.connect(filter); oscs[2]!.connect(sub).connect(filter);
  vibrato(b, oscs, n, end, 5.4, 14, 0.28);
  filter.connect(amp).connect(b.gate);
  return b.finish(end);
}

/** Pad e cordas: várias serras fora de fase, com ataque lento. */
function ensemble(o: { detune: number[]; type: OscillatorType; envelope: Envelope; cutoff: (hz: number, v: number) => number; highpass: number; vibrato: number; sweep: number }) {
  return (b: Builder, n: NoteOn, trim: number): Voice => {
    const hz = midiToHz(n.midi);
    const amp = b.gain(0);
    const end = shape(amp.gain, n, trim * loudness(n.velocity) * 1.25, o.envelope);
    const filter = b.filter("lowpass", o.cutoff(hz, n.velocity), 0.8);
    if (o.sweep > 0) {
      const lfo = b.osc("sine", 0.19 + (n.midi % 5) * 0.03, end);
      const depth = b.gain(o.sweep);
      lfo.connect(depth).connect(filter.detune);
    }
    const oscs = o.detune.map((cents, i) => {
      const osc = b.osc(o.type, hz, end, cents);
      const pan = b.ctx.createStereoPanner();
      pan.pan.value = (i / (o.detune.length - 1) - 0.5) * 1.1;
      osc.connect(pan).connect(filter);
      return osc;
    });
    if (o.vibrato > 0) vibrato(b, oscs, n, end, 5.1 + (n.midi % 3) * 0.25, o.vibrato, 0.22);
    filter.connect(b.filter("highpass", o.highpass)).connect(amp).connect(b.gate);
    return b.finish(end);
  };
}

const pad = ensemble({
  type: "sawtooth", detune: [-13, -4, 5, 12], highpass: 120, vibrato: 0, sweep: 500,
  envelope: { attack: 0.22, decay: 0.6, sustain: 0.85, release: 0.32 }, cutoff: (hz, v) => Math.min(4200, 420 + hz * 1.6 + 700 * v),
});
const strings = ensemble({
  type: "sawtooth", detune: [-9, 0, 8], highpass: 190, vibrato: 11, sweep: 0,
  envelope: { attack: 0.075, decay: 0.4, sustain: 0.9, release: 0.12 }, cutoff: (hz, v) => Math.min(6500, 1300 + hz * 2 + 2200 * v),
});

function synthBass(b: Builder, n: NoteOn, trim: number): Voice {
  const hz = midiToHz(n.midi);
  const amp = b.gain(0);
  const end = shape(amp.gain, n, trim * loudness(n.velocity) * 1.2, { attack: 0.004, decay: 0.25, sustain: 0.7, release: 0.035 });
  const one = b.filter("lowpass", hz * 2, 1.1);
  const two = b.filter("lowpass", hz * 2, 2.4);
  for (const filter of [one, two]) {
    filter.frequency.setValueAtTime(Math.min(4200, hz * 4 + 1900 * n.velocity), n.time);
    filter.frequency.setTargetAtTime(hz * 2.2 + 130, n.time + 0.005, 0.11);
  }
  const saw = b.osc("sawtooth", hz, end, -3);
  const square = b.osc("square", hz, end, 4);
  const sub = b.osc("sine", hz, end);
  const mix = b.gain(0.45);
  const low = b.gain(0.75);
  saw.connect(one); square.connect(mix).connect(one);
  one.connect(two).connect(amp);
  sub.connect(low).connect(amp);
  amp.connect(b.gate);
  return b.finish(end);
}

const NOTE_VOICES: Record<Exclude<InstrumentId, "drum_kit">, (b: Builder, n: NoteOn, trim: number) => Voice> = {
  piano: struck("piano", 0.09), electric_piano: struck("electric_piano", 0.07), organ, pluck: struck("pluck", 0.16),
  synth_lead: lead, synth_pad: pad, strings, bass_synth: synthBass, bass_electric: struck("bass_electric", 0.045),
};

export function playNote(ctx: BaseAudioContext, out: AudioNode, instrument: Exclude<InstrumentId, "drum_kit">, n: NoteOn): Voice {
  return NOTE_VOICES[instrument](new Builder(ctx, out, n.time), n, TRIM[instrument]);
}

export function playDrum(ctx: BaseAudioContext, out: AudioNode, drum: DrumId, time: number, velocity: number): Voice {
  const b = new Builder(ctx, out, time);
  const source = ctx.createBufferSource();
  source.buffer = soundBuffer({ drum, rate: ctx.sampleRate });
  const amp = b.gain(TRIM.drum_kit * DRUM_LEVEL[drum] * loudness(velocity));
  source.connect(amp).connect(b.gate);
  const end = time + source.buffer.duration;
  b.run(source, end);
  return b.finish(end, drum);
}

const COMPUTED: ReadonlySet<InstrumentId> = new Set<ToneId>(["piano", "electric_piano", "pluck", "bass_electric"]);

/** O som calculado que a nota vai pedir, ou null para os instrumentos feitos de osciladores, que nascem na hora. */
export function soundOf(instrument: InstrumentId, { midi, drum }: { midi: number | null; drum: DrumId | null }, rate: number): Sound | null {
  if (drum) return { drum, rate };
  return midi !== null && COMPUTED.has(instrument) ? { tone: instrument as ToneId, midi, rate } : null;
}
