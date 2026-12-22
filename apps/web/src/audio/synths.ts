import { midiToHz } from "@songdev/core";
import { loudness, shape, vibrato, type Builder, type Envelope, type NoteOn, type Voice } from "./builder.ts";

/** Sons feitos de osciladores, que nascem na hora de tocar. `level` equilibra o volume entre os timbres. */
export type Play = (b: Builder, n: NoteOn) => Voice;

/** Uma onda por contexto de áudio, montada a partir do volume de cada harmônica. */
function wave(levels: readonly (readonly [harmonic: number, level: number])[]): (ctx: BaseAudioContext) => PeriodicWave {
  const made = new WeakMap<BaseAudioContext, PeriodicWave>();
  return (ctx) => {
    let ready = made.get(ctx);
    if (!ready) {
      const size = Math.max(...levels.map(([harmonic]) => harmonic)) + 1;
      const imag = new Float32Array(size);
      for (const [harmonic, level] of levels) imag[harmonic] = level;
      made.set(ctx, ready = ctx.createPeriodicWave(new Float32Array(size), imag));
    }
    return ready;
  };
}

/** Registros do órgão sobre a oitava de baixo: 16', 8', 5⅓', 4', 2⅔', 2', 1⅓'. */
const drawbars = wave([[1, 0.55], [2, 1], [3, 0.42], [4, 0.62], [6, 0.3], [8, 0.26], [12, 0.12], [16, 0.08]]);

export const organ = (level: number): Play => (b, n) => {
  const amp = b.gain(0);
  const end = shape(amp.gain, n, level * (0.55 + 0.45 * n.velocity), { attack: 0.006, decay: 0.05, sustain: 0.88, release: 0.03 });
  const osc = b.osc(drawbars(b.ctx), midiToHz(n.midi) / 2, end);
  // Caixa giratória: um pouco de altura e de volume balançando juntos.
  const rotor = b.osc("sine", 5.9, end);
  const pitch = b.gain(5);
  const swell = b.gain(level * 0.09);
  rotor.connect(pitch).connect(osc.detune);
  rotor.connect(swell).connect(amp.gain);
  // O balanço soma ao volume e não pode sobrar depois da soltura.
  const lid = b.gain(1);
  lid.gain.setTargetAtTime(0, n.time + n.seconds, 0.025);
  osc.connect(b.filter("lowpass", 5200)).connect(amp).connect(lid).connect(b.gate);
  return b.finish(end);
};

/** Duas serras, uma oitava de quadrada embaixo e o filtro que fecha depois do ataque. */
export const classicLead = (level: number): Play => (b, n) => {
  const hz = midiToHz(n.midi);
  const amp = b.gain(0);
  const end = shape(amp.gain, n, level * loudness(n.velocity), { attack: 0.008, decay: 0.18, sustain: 0.72, release: 0.07 });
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
};

/** Pulso de um quarto, o som dos videogames antigos: liga e desliga seco, sem filtro. */
const pulse = wave(Array.from({ length: 40 }, (_, i) => [i + 1, Math.sin((Math.PI * (i + 1)) / 4) / (i + 1)] as const));
export const chipLead = (level: number): Play => (b, n) => {
  const amp = b.gain(0);
  const end = shape(amp.gain, n, level * loudness(n.velocity), { attack: 0.002, decay: 0.09, sustain: 0.6, release: 0.008 });
  const osc = b.osc(pulse(b.ctx), midiToHz(n.midi), end);
  vibrato(b, [osc], n, end, 6.5, 22, 0.2);
  osc.connect(amp).connect(b.gate);
  return b.finish(end);
};

/** Quase uma flauta: triângulo com um pouco da oitava, ataque macio e vibrato lento. */
export const softLead = (level: number): Play => (b, n) => {
  const hz = midiToHz(n.midi);
  const amp = b.gain(0);
  const end = shape(amp.gain, n, level * loudness(n.velocity), { attack: 0.035, decay: 0.3, sustain: 0.85, release: 0.09 });
  const oscs = [b.osc("triangle", hz, end), b.osc("sine", hz * 2, end)];
  const octave = b.gain(0.16);
  const filter = b.filter("lowpass", hz * 3 + 500);
  oscs[0]!.connect(filter); oscs[1]!.connect(octave).connect(filter);
  vibrato(b, oscs, n, end, 4.8, 12, 0.3);
  filter.connect(amp).connect(b.gate);
  return b.finish(end);
};

/** Cinco serras abertas no estéreo, como nas músicas de festa. */
export const brightLead = (level: number): Play => (b, n) => {
  const hz = midiToHz(n.midi);
  const amp = b.gain(0);
  const end = shape(amp.gain, n, level * loudness(n.velocity), { attack: 0.004, decay: 0.25, sustain: 0.8, release: 0.11 });
  const filter = b.filter("highpass", hz * 0.9);
  for (const [cents, side] of [[0, 0], [-10, -0.6], [11, 0.6], [-21, 0.9], [22, -0.9]] as const) {
    const pan = b.ctx.createStereoPanner();
    pan.pan.value = side;
    b.osc("sawtooth", hz, end, cents).connect(pan).connect(filter);
  }
  filter.connect(b.filter("highshelf", 3000, 0.7, 5)).connect(amp).connect(b.gate);
  return b.finish(end);
};

/** Modulação de frequência fora de harmonia: brilho de metal no ataque, que assenta na nota. */
export const metallicLead = (level: number): Play => (b, n) => {
  const hz = midiToHz(n.midi);
  const amp = b.gain(0);
  const end = shape(amp.gain, n, level * loudness(n.velocity), { attack: 0.003, decay: 0.35, sustain: 0.6, release: 0.1 });
  const carrier = b.osc("sine", hz, end);
  for (const [ratio, start, rest] of [[3.5, 2.6, 0.7], [2, 1.2, 0.9]] as const) {
    const depth = b.gain(0);
    depth.gain.setValueAtTime(hz * ratio * start * (0.4 + 0.6 * n.velocity), n.time);
    depth.gain.setTargetAtTime(hz * ratio * rest * 0.5, n.time, 0.22);
    b.osc("sine", hz * ratio, end).connect(depth).connect(carrier.frequency);
  }
  carrier.connect(b.filter("lowpass", 9000)).connect(amp).connect(b.gate);
  return b.finish(end);
};

interface EnsembleOptions {
  level: number;
  detune: number[];
  type: OscillatorType | ((ctx: BaseAudioContext) => PeriodicWave);
  envelope: Envelope;
  cutoff: (hz: number, velocity: number) => number;
  resonance?: number;
  highpass: number;
  vibrato?: number;
  /** Quanto o filtro passeia, em centésimos, e com que pressa. */
  sweep?: { cents: number; hz: number };
  /** Volume de um tom puro uma oitava abaixo. */
  below?: number;
}
/** Pads e cordas: várias ondas fora de fase, com ataque lento. */
const ensemble = (o: EnsembleOptions): Play => (b, n) => {
  const hz = midiToHz(n.midi);
  const amp = b.gain(0);
  const end = shape(amp.gain, n, o.level * loudness(n.velocity), o.envelope);
  const filter = b.filter("lowpass", o.cutoff(hz, n.velocity), o.resonance ?? 0.8);
  if (o.sweep) {
    const lfo = b.osc("sine", o.sweep.hz + (n.midi % 5) * 0.03, end);
    const depth = b.gain(o.sweep.cents);
    lfo.connect(depth).connect(filter.detune);
  }
  const type = typeof o.type === "function" ? o.type(b.ctx) : o.type;
  const oscs = o.detune.map((cents, i) => {
    const osc = b.osc(type, hz, end, cents);
    const pan = b.ctx.createStereoPanner();
    pan.pan.value = (i / (o.detune.length - 1) - 0.5) * 1.1;
    osc.connect(pan).connect(filter);
    return osc;
  });
  if (o.below) b.osc("sine", hz / 2, end).connect(b.gain(o.below)).connect(filter);
  if (o.vibrato) vibrato(b, oscs, n, end, 5.1 + (n.midi % 3) * 0.25, o.vibrato, 0.22);
  filter.connect(b.filter("highpass", o.highpass)).connect(amp).connect(b.gate);
  return b.finish(end);
};

export const warmPad = (level: number): Play => ensemble({
  level, type: "sawtooth", detune: [-13, -4, 5, 12], highpass: 120, sweep: { cents: 500, hz: 0.19 },
  envelope: { attack: 0.22, decay: 0.6, sustain: 0.85, release: 0.32 }, cutoff: (hz, v) => Math.min(4200, 420 + hz * 1.6 + 700 * v),
});
/** Oitavas puras empilhadas, como taças de cristal. */
const glass = wave([[1, 0.7], [2, 0.5], [4, 0.42], [6, 0.12], [8, 0.24], [16, 0.1]]);
export const crystalPad = (level: number): Play => ensemble({
  level, type: glass, detune: [-8, 0, 7], highpass: 260,
  envelope: { attack: 0.09, decay: 0.9, sustain: 0.7, release: 0.5 }, cutoff: () => 12_000,
});
export const darkPad = (level: number): Play => ensemble({
  level, type: "sawtooth", detune: [-9, 0, 8], highpass: 50, below: 0.8, sweep: { cents: 250, hz: 0.11 },
  envelope: { attack: 0.3, decay: 0.8, sustain: 0.9, release: 0.4 }, cutoff: (hz, v) => Math.min(900, 150 + hz * 0.9 + 150 * v),
});
/** O filtro ressonante sobe e desce o tempo todo. */
export const movingPad = (level: number): Play => ensemble({
  level, type: "sawtooth", detune: [-15, -5, 6, 16], highpass: 140, resonance: 9, sweep: { cents: 1900, hz: 0.42 },
  envelope: { attack: 0.14, decay: 0.6, sustain: 0.85, release: 0.3 }, cutoff: (hz, v) => Math.min(3200, 700 + hz * 2 + 500 * v),
});
export const synthStrings = (level: number): Play => ensemble({
  level, type: "sawtooth", detune: [-9, 0, 8], highpass: 190, vibrato: 11,
  envelope: { attack: 0.075, decay: 0.4, sustain: 0.9, release: 0.12 }, cutoff: (hz, v) => Math.min(6500, 1300 + hz * 2 + 2200 * v),
});

interface BassOptions {
  level: number;
  /** Ondas somadas antes do filtro. */
  waves: { type: OscillatorType; cents: number; gain: number; octave?: number }[];
  /** Tom puro que passa por fora do filtro e segura o grave. */
  pure: number;
  envelope: Envelope;
  open: (hz: number, velocity: number) => number;
  rest: (hz: number) => number;
  fall: number;
  /** Ressonância dos dois filtros em série. */
  resonance: [number, number];
}
const filteredBass = (o: BassOptions): Play => (b, n) => {
  const hz = midiToHz(n.midi);
  const amp = b.gain(0);
  const end = shape(amp.gain, n, o.level * loudness(n.velocity), o.envelope);
  const [one, two] = o.resonance.map((q) => b.filter("lowpass", hz * 2, q)) as [BiquadFilterNode, BiquadFilterNode];
  for (const filter of [one, two]) {
    filter.frequency.setValueAtTime(o.open(hz, n.velocity), n.time);
    filter.frequency.setTargetAtTime(o.rest(hz), n.time + 0.005, o.fall);
  }
  for (const { type, cents, gain, octave = 0 } of o.waves) b.osc(type, hz * 2 ** octave, end, cents).connect(b.gain(gain)).connect(one);
  one.connect(two).connect(amp);
  b.osc("sine", hz, end).connect(b.gain(o.pure)).connect(amp);
  amp.connect(b.gate);
  return b.finish(end);
};

export const classicBass = (level: number): Play => filteredBass({
  level, pure: 0.75, waves: [{ type: "sawtooth", cents: -3, gain: 1 }, { type: "square", cents: 4, gain: 0.45 }],
  envelope: { attack: 0.004, decay: 0.25, sustain: 0.7, release: 0.035 }, resonance: [1.1, 2.4],
  open: (hz, v) => Math.min(4200, hz * 4 + 1900 * v), rest: (hz) => hz * 2.2 + 130, fall: 0.11,
});
/** Uma serra só e o filtro no limite do assobio: quanto mais forte a nota, mais ele abre. */
export const acidBass = (level: number): Play => filteredBass({
  level, pure: 0.25, waves: [{ type: "sawtooth", cents: 0, gain: 1 }],
  envelope: { attack: 0.003, decay: 0.3, sustain: 0.75, release: 0.02 }, resonance: [2, 16],
  open: (hz, v) => Math.min(5200, hz * 5 + 3400 * v ** 2), rest: (hz) => hz * 3 + 220, fall: 0.13,
});
/** Três serras desafinadas e uma quadrada na oitava de baixo. */
export const fatBass = (level: number): Play => filteredBass({
  level, pure: 0.3,
  waves: [{ type: "sawtooth", cents: -14, gain: 0.7 }, { type: "sawtooth", cents: 0, gain: 0.7 }, { type: "sawtooth", cents: 13, gain: 0.7 }, { type: "square", cents: 0, gain: 0.5, octave: -1 }],
  envelope: { attack: 0.006, decay: 0.4, sustain: 0.85, release: 0.05 }, resonance: [0.7, 1.2],
  open: (hz, v) => Math.min(3000, hz * 6 + 900 * v), rest: (hz) => hz * 5 + 250, fall: 0.25,
});

/** O grave do 808: quase um tom puro, com um tombo rápido na entrada. As harmônicas fracas o mantêm audível em caixas pequenas. */
const rounded = wave([[1, 1], [2, 0.16], [3, 0.2], [5, 0.05]]);
export const subBass = (level: number): Play => (b, n) => {
  const hz = midiToHz(n.midi);
  const amp = b.gain(0);
  const end = shape(amp.gain, n, level * loudness(n.velocity), { attack: 0.004, decay: 0.7, sustain: 0.55, release: 0.07 });
  const osc = b.osc(rounded(b.ctx), hz, end);
  osc.detune.setValueAtTime(900, n.time);
  osc.detune.setTargetAtTime(0, n.time, 0.012);
  osc.connect(amp).connect(b.gate);
  return b.finish(end);
};
