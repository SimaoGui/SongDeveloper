import { DRUMS, TIMBRES, type DrumId, type TimbreId } from "@songdev/core";
import { biquad, finish, make, noise, reverberate, TAU, type Samples } from "./dsp.ts";

/**
 * As baterias, calculadas amostra a amostra. Cada peça tem uma receita só; o que muda entre os kits são os números.
 * Duas delas tocam gravações, e o som calculado cobre a falta do arquivo.
 */
export type KitId = { [K in TimbreId]: (typeof TIMBRES)[K]["instrument"] extends "drum_kit" ? K : never }[TimbreId];
export const isKit = (timbre: TimbreId): timbre is KitId => TIMBRES[timbre].instrument === "drum_kit";

type Render = (rate: number) => Samples;
/** Soma `amount` de uma sala pequena. */
interface Room { amount: number; seconds: number }

function tone(out: Samples, rate: number, from: number, to: number, fall: number, decay: number, gain: number): void {
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    phase += (TAU * (to + (from - to) * Math.exp(-t / fall))) / rate;
    out[i]! += Math.sin(phase) * Math.exp(-t / decay) * gain;
  }
}
function grit(out: Samples, rate: number, seed: number, filter: (x: number) => number, decay: number, gain: number): void {
  const rnd = noise(seed);
  for (let i = 0; i < out.length; i++) out[i]! += filter(rnd()) * Math.exp(-i / rate / decay) * gain;
}
const drive = (out: Samples, amount: number) => { for (let i = 0; i < out.length; i++) out[i] = Math.tanh(amount * out[i]!); };
function done(out: Samples, rate: number, peak: number, room?: Room): Samples {
  if (room) reverberate(out, rate, room.seconds, room.amount);
  return finish(out, rate, peak);
}

interface KickSpec { seconds: number; from: number; to: number; fall: number; decay: number; drive: number; click: { hz: number; gain: number; decay: number }; thud?: number; peak: number; room?: Room }
const kick = (o: KickSpec): Render => (rate) => {
  const out = make(o.seconds, rate);
  tone(out, rate, o.from, o.to, o.fall, o.decay, 1);
  // O couro solto dentro do bumbo de verdade.
  if (o.thud) grit(out, rate, 23, biquad("lowpass", 340, 0.8, rate), 0.03, o.thud);
  drive(out, o.drive);
  grit(out, rate, 17, biquad("bandpass", o.click.hz, 0.8, rate), o.click.decay, o.click.gain);
  return done(out, rate, o.peak, o.room);
};

interface SnareSpec {
  seconds: number;
  /** Tons da pele: altura, queda e volume. */
  skin: [hz: number, decay: number, gain: number][];
  bend: number; wires: { low: number; high: number; decay: number; gain: number; snap: number }; drive: number; peak: number; room?: Room;
}
const snare = (o: SnareSpec): Render => (rate) => {
  const out = make(o.seconds, rate);
  for (const [hz, decay, gain] of o.skin) tone(out, rate, hz * o.bend, hz, 0.012, decay, gain);
  const { low, high, decay, gain, snap } = o.wires;
  const wires = biquad("highpass", low, 0.7, rate), air = biquad("lowpass", high, 0.7, rate);
  const rnd = noise(29);
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    out[i]! += air(wires(rnd())) * gain * ((1 - snap) * Math.exp(-t / decay) + snap * Math.exp(-t / 0.02));
  }
  drive(out, o.drive);
  return done(out, rate, o.peak, o.room);
};

interface HatSpec { seconds: number; decay: number; metal: number; hiss: number; pitch: number; high: number; top?: number; peak: number; room?: Room }
/** Seis ondas quadradas fora de harmonia, como nas baterias eletrônicas dos anos 80, mais o chiado do prato. */
const hat = (o: HatSpec): Render => (rate) => {
  const out = make(o.seconds, rate);
  const partials = [317, 465, 548, 667, 812, 1130].map((hz) => (hz * o.pitch) / rate);
  const rnd = noise(43);
  const first = biquad("highpass", o.high, 0.8, rate), second = biquad("highpass", o.high * 0.89, 0.7, rate);
  const top = o.top ? biquad("lowpass", o.top, 0.7, rate) : (x: number) => x;
  for (let i = 0; i < out.length; i++) {
    let x = 0;
    for (const p of partials) x += (i * p) % 1 < 0.5 ? 1 : -1;
    const t = i / rate;
    out[i] = top(second(first(x * o.metal + rnd() * o.hiss))) * (0.8 * Math.exp(-t / o.decay) + 0.2 * Math.exp(-t / 0.006));
  }
  return done(out, rate, o.peak, o.room);
};

interface ClapSpec { seconds: number; hz: number; q: number; hands: number[]; tail: number; tailGain: number; drive: number; peak: number; room?: Room }
const clap = (o: ClapSpec): Render => (rate) => {
  const out = make(o.seconds, rate);
  const rnd = noise(61);
  const band = biquad("bandpass", o.hz, o.q, rate), edge = biquad("highpass", o.hz * 0.52, 0.7, rate);
  const last = o.hands.at(-1)! + 0.009;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    let level = 0;
    for (const h of o.hands) if (t >= h) level = Math.max(level, Math.exp(-(t - h) / 0.0055));
    if (t >= last) level = Math.max(level, o.tailGain * Math.exp(-(t - last) / o.tail));
    out[i] = Math.tanh(o.drive * edge(band(rnd()))) * level;
  }
  return done(out, rate, o.peak, o.room);
};

interface TomSpec { seconds: number; from: number; to: number; fall: number; decay: number; drive: number; skin: number; modes?: boolean; peak: number; room?: Room }
const tom = (o: TomSpec): Render => (rate) => {
  const out = make(o.seconds, rate);
  tone(out, rate, o.from, o.to, o.fall, o.decay, 1);
  // Uma pele esticada vibra também nestas proporções, fora da série harmônica.
  if (o.modes) for (const [ratio, gain] of [[1.59, 0.4], [2.14, 0.22], [2.65, 0.12]] as const) tone(out, rate, o.from * ratio, o.to * ratio, o.fall, o.decay * 0.45, gain);
  drive(out, o.drive);
  if (o.skin) grit(out, rate, 71, biquad("bandpass", 900, 0.9, rate), 0.012, o.skin);
  return done(out, rate, o.peak, o.room);
};

/** Memória curta e poucos bits, como num amostrador antigo ou numa fita gasta. */
const worn = (render: Render, hz: number, top: number, bits: number): Render => (rate) => {
  const out = render(rate);
  const peak = out.reduce((max, x) => Math.max(max, Math.abs(x)), 0);
  const step = rate / hz, levels = 2 ** (bits - 1);
  const soft = biquad("lowpass", top, 0.7, rate);
  for (let i = 0, held = 0, next = 0; i < out.length; i++) {
    if (i >= next) { held = Math.round(out[i]! * levels) / levels; next += step; }
    out[i] = soft(held);
  }
  return finish(out, rate, peak);
};

type Kit = Record<DrumId, Render>;
const HALL: Room = { amount: 0.35, seconds: 0.7 }, BOOTH: Room = { amount: 0.16, seconds: 0.28 };
const acoustic: Kit = {
  kick: kick({ seconds: 0.45, from: 118, to: 61, fall: 0.016, decay: 0.095, drive: 1.4, click: { hz: 2300, gain: 0.7, decay: 0.005 }, thud: 1.6, peak: 0.95, room: BOOTH }),
  snare: snare({ seconds: 0.5, skin: [[196, 0.085, 0.7], [312, 0.05, 0.35], [441, 0.035, 0.22], [587, 0.025, 0.14]], bend: 1.12, wires: { low: 1300, high: 7800, decay: 0.095, gain: 0.8, snap: 0.3 }, drive: 1.1, peak: 0.92, room: BOOTH }),
  hihat_closed: hat({ seconds: 0.22, decay: 0.036, metal: 0.05, hiss: 0.75, pitch: 2.35, high: 5200, top: 12_500, peak: 0.8, room: BOOTH }),
  hihat_open: hat({ seconds: 0.95, decay: 0.3, metal: 0.07, hiss: 0.7, pitch: 2.35, high: 4600, top: 12_500, peak: 0.8, room: BOOTH }),
  clap: clap({ seconds: 0.4, hz: 1650, q: 0.7, hands: [0, 0.007, 0.013, 0.021, 0.026], tail: 0.028, tailGain: 0.5, drive: 2, peak: 0.9, room: HALL }),
  tom: tom({ seconds: 0.75, from: 158, to: 118, fall: 0.06, decay: 0.2, drive: 1.1, skin: 0.35, modes: true, peak: 0.92, room: BOOTH }),
};

export const KITS: Record<KitId, Kit> = {
  classic_kit: {
    kick: kick({ seconds: 0.55, from: 190, to: 49, fall: 0.028, decay: 0.15, drive: 1.7, click: { hz: 3200, gain: 0.55, decay: 0.004 }, peak: 0.95 }),
    snare: snare({ seconds: 0.34, skin: [[182, 0.07, 0.75], [331, 0.045, 0.4]], bend: 1.3, wires: { low: 1700, high: 9500, decay: 0.075, gain: 0.85, snap: 0.25 }, drive: 1.3, peak: 0.92 }),
    hihat_closed: hat({ seconds: 0.12, decay: 0.026, metal: 0.16, hiss: 0.5, pitch: 1.55, high: 7200, peak: 0.8 }),
    hihat_open: hat({ seconds: 0.62, decay: 0.2, metal: 0.16, hiss: 0.5, pitch: 1.55, high: 7200, peak: 0.8 }),
    clap: clap({ seconds: 0.36, hz: 1250, q: 1.1, hands: [0, 0.011, 0.022], tail: 0.085, tailGain: 0.85, drive: 3.2, peak: 0.9 }),
    tom: tom({ seconds: 0.6, from: 205, to: 108, fall: 0.05, decay: 0.17, drive: 1.35, skin: 0.3, peak: 0.92 }),
  },
  // Bumbo que canta por quase um segundo, caixa fina e pratos só de metal.
  kit_808: {
    kick: kick({ seconds: 1.3, from: 132, to: 46, fall: 0.022, decay: 0.42, drive: 1.25, click: { hz: 1500, gain: 0.12, decay: 0.003 }, peak: 0.95 }),
    snare: snare({ seconds: 0.3, skin: [[178, 0.055, 0.85], [336, 0.03, 0.6]], bend: 1.02, wires: { low: 2600, high: 14_000, decay: 0.05, gain: 0.42, snap: 0.2 }, drive: 1, peak: 0.92 }),
    hihat_closed: hat({ seconds: 0.16, decay: 0.03, metal: 0.3, hiss: 0, pitch: 1.18, high: 8600, peak: 0.8 }),
    hihat_open: hat({ seconds: 0.8, decay: 0.24, metal: 0.3, hiss: 0, pitch: 1.18, high: 8600, peak: 0.8 }),
    clap: clap({ seconds: 0.55, hz: 1050, q: 1.8, hands: [0, 0.01, 0.02], tail: 0.14, tailGain: 0.7, drive: 2, peak: 0.9 }),
    tom: tom({ seconds: 0.8, from: 175, to: 128, fall: 0.04, decay: 0.24, drive: 1, skin: 0, peak: 0.92 }),
  },
  // Tudo curto, forte e brilhante, para a pista.
  dance_kit: {
    kick: kick({ seconds: 0.5, from: 330, to: 52, fall: 0.019, decay: 0.17, drive: 3.4, click: { hz: 4500, gain: 0.8, decay: 0.0025 }, peak: 0.95 }),
    snare: snare({ seconds: 0.3, skin: [[212, 0.05, 0.6], [402, 0.025, 0.3]], bend: 1.6, wires: { low: 900, high: 15_000, decay: 0.09, gain: 1.1, snap: 0.1 }, drive: 2.2, peak: 0.92 }),
    hihat_closed: hat({ seconds: 0.12, decay: 0.02, metal: 0.1, hiss: 0.9, pitch: 2, high: 9000, peak: 0.8 }),
    hihat_open: hat({ seconds: 0.5, decay: 0.16, metal: 0.12, hiss: 0.9, pitch: 2, high: 8200, peak: 0.8 }),
    clap: clap({ seconds: 0.4, hz: 1900, q: 0.8, hands: [0, 0.009, 0.018, 0.027], tail: 0.07, tailGain: 0.9, drive: 5, peak: 0.9, room: { amount: 0.2, seconds: 0.35 } }),
    tom: tom({ seconds: 0.5, from: 330, to: 132, fall: 0.045, decay: 0.14, drive: 2.4, skin: 0.15, peak: 0.92 }),
  },
  acoustic_kit: acoustic,
  lofi_kit: {
    kick: worn(kick({ seconds: 0.4, from: 135, to: 56, fall: 0.02, decay: 0.11, drive: 2.2, click: { hz: 1100, gain: 0.35, decay: 0.006 }, thud: 1.2, peak: 0.95 }), 11_000, 2200, 7),
    snare: worn(acoustic.snare, 10_000, 3400, 6),
    hihat_closed: worn(hat({ seconds: 0.14, decay: 0.028, metal: 0.12, hiss: 0.6, pitch: 1.4, high: 3600, peak: 0.8 }), 13_000, 5600, 5),
    hihat_open: worn(hat({ seconds: 0.5, decay: 0.15, metal: 0.12, hiss: 0.6, pitch: 1.4, high: 3600, peak: 0.8 }), 13_000, 5600, 5),
    clap: worn(acoustic.clap, 10_000, 3000, 6),
    tom: worn(acoustic.tom, 10_000, 2000, 7),
  },
  // Peles graves e pesadas em uma sala grande.
  rock_kit: {
    kick: kick({ seconds: 0.7, from: 165, to: 54, fall: 0.02, decay: 0.14, drive: 2.6, click: { hz: 3900, gain: 1.1, decay: 0.006 }, thud: 1.2, peak: 0.95, room: HALL }),
    snare: snare({ seconds: 0.85, skin: [[168, 0.13, 0.95], [268, 0.075, 0.45], [378, 0.05, 0.25]], bend: 1.2, wires: { low: 850, high: 8800, decay: 0.15, gain: 0.85, snap: 0.25 }, drive: 2, peak: 0.92, room: HALL }),
    hihat_closed: hat({ seconds: 0.3, decay: 0.055, metal: 0.1, hiss: 0.6, pitch: 1.9, high: 4300, top: 11_000, peak: 0.8, room: BOOTH }),
    hihat_open: hat({ seconds: 1.3, decay: 0.45, metal: 0.12, hiss: 0.6, pitch: 1.9, high: 3800, top: 11_000, peak: 0.8, room: HALL }),
    clap: clap({ seconds: 0.7, hz: 1150, q: 0.7, hands: [0, 0.012, 0.019, 0.03], tail: 0.05, tailGain: 0.7, drive: 3, peak: 0.9, room: { amount: 0.6, seconds: 0.8 } }),
    tom: tom({ seconds: 1, from: 128, to: 84, fall: 0.07, decay: 0.27, drive: 1.7, skin: 0.5, modes: true, peak: 0.92, room: HALL }),
  },
};

/** Peça por peça, para o bumbo, a caixa e os pratos guardarem a mesma proporção em todas as baterias. */
export const KIT_LEVEL: Record<KitId, Record<DrumId, number>> = {
  classic_kit: { kick: 0.961, snare: 0.729, hihat_closed: 0.447, hihat_open: 0.312, clap: 0.653, tom: 0.663 },
  kit_808: { kick: 0.718, snare: 0.946, hihat_closed: 1.02, hihat_open: 0.647, clap: 0.712, tom: 0.588 },
  dance_kit: { kick: 0.84, snare: 0.412, hihat_closed: 0.512, hihat_open: 0.368, clap: 0.477, tom: 0.546 },
  acoustic_kit: { kick: 1.4, snare: 0.76, hihat_closed: 0.427, hihat_open: 0.275, clap: 1.09, tom: 0.76 },
  lofi_kit: { kick: 0.876, snare: 0.804, hihat_closed: 0.531, hihat_open: 0.387, clap: 1.06, tom: 0.727 },
  rock_kit: { kick: 1.03, snare: 0.488, hihat_closed: 0.336, hihat_open: 0.232, clap: 0.794, tom: 0.644 },
};

const RECORDED: ReadonlySet<TimbreId> = new Set<KitId>(["acoustic_kit", "rock_kit"]);
export const isRecordedKit = (kit: TimbreId): boolean => RECORDED.has(kit);
/** A partir de que força vale cada camada: batida fraca, média e forte são gravações diferentes. */
export const LAYERS = [0, 0.6, 0.84] as const;
/** Gravações de cada camada, tocadas em rodízio: a mesma repetida soa como metralhadora. */
export const TAKES = 3;
/** Lugar de uma batida no arquivo do kit, guardado no campo `midi`. `nth` conta as batidas da mesma peça no loop. */
export const kitSlot = (drum: DrumId, velocity: number, nth: number): number =>
  (DRUMS.indexOf(drum) * LAYERS.length + LAYERS.findLastIndex((from) => velocity >= from)) * TAKES + (nth % TAKES);
