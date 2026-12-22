import { midiToHz, type DrumId } from "@songdev/core";
import { biquad, finish, noise } from "./dsp.ts";

/**
 * Sons que decaem sozinhos (cordas percutidas, dedilhadas e bateria), calculados amostra a amostra.
 * Ficam mais ricos que osciladores ao vivo e custam quase nada na hora de tocar.
 */
export type ToneId = "piano" | "electric_piano" | "pluck" | "bass_electric";
type Samples = Float32Array<ArrayBuffer>;
const TAU = 2 * Math.PI;
const make = (seconds: number, rate: number): Samples => new Float32Array(Math.round(seconds * rate));

/** Piano: parciais levemente desafinadas entre si, cada uma com queda rápida e depois lenta, mais o martelo. */
export function piano(midi: number, rate: number): Samples {
  const f0 = midiToHz(midi);
  const ring = 3.4 * 2 ** ((48 - midi) / 20);
  const out = make(Math.min(6, Math.max(1.2, ring * 2.2)), rate);
  const stretch = Math.min(0.008, 2.6e-4 * 2 ** ((midi - 60) / 11));
  const brightness = 1500 + f0 * 2.2;
  for (let n = 1; n <= 26; n++) {
    const f = n * f0 * Math.sqrt(1 + stretch * n * n);
    if (f > Math.min(11_000, rate * 0.42)) break;
    const level = (Math.abs(Math.sin((n * Math.PI) / 7.6)) + 0.04) * n ** -0.55 * Math.exp(-f / brightness);
    const tau = ring / (1 + 0.32 * (n - 1) + (f / 3800) ** 1.6);
    const fast = Math.exp(-1 / (tau * 0.28 * rate));
    const slow = Math.exp(-1 / (tau * 1.15 * rate));
    const end = Math.min(out.length, Math.ceil(tau * 1.15 * rate * 7));
    // Duas cordas por nota, quase iguais: é o batimento lento que dá vida ao som.
    for (const [detune, share] of [[1 - 0.00022, 0.55], [1 + 0.00026, 0.45]] as const) {
      const step = (TAU * f * detune) / rate;
      const c = Math.cos(step), s = Math.sin(step);
      let re = 0, im = 1; // sen e cos girados a cada amostra, sem chamar Math.sin
      let a = level * share * 0.68, b = level * share * 0.32;
      for (let i = 0; i < end; i++) {
        out[i]! += re * (a + b);
        const next = re * c + im * s;
        im = im * c - re * s; re = next;
        a *= fast; b *= slow;
      }
    }
  }
  const rnd = noise(midi * 7919 + 11);
  const felt = biquad("lowpass", 900 + f0, 0.7, rate);
  const wood = biquad("bandpass", 190, 1.6, rate);
  const knock = Math.min(out.length, Math.round(rate * 0.09));
  for (let i = 0; i < knock; i++) {
    const t = i / rate;
    const x = rnd();
    out[i]! += felt(x) * 0.34 * Math.exp(-t / 0.006) + wood(x) * 0.5 * Math.exp(-t / 0.02);
  }
  softStart(out, rate, 0.0012);
  return finish(out, rate);
}

/** Teclado elétrico: modulação de fase com a haste metálica no ataque. */
export function electricPiano(midi: number, rate: number): Samples {
  const f = midiToHz(midi);
  const ring = 2.3 * 2 ** ((55 - midi) / 28);
  const out = make(Math.min(5.5, ring * 3), rate);
  const tine = [14, 9, 5, 3].find((r) => r * f < 6500) ?? 1;
  const bark = 1.25 * Math.min(1, (900 / f) ** 0.35);
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const w = TAU * f * t;
    const body = Math.sin(w + bark * (0.28 + 0.72 * Math.exp(-t / 0.55)) * Math.sin(w * 1.0007));
    const bell = Math.sin(w + 0.75 * Math.exp(-t / 0.11) * Math.sin(w * tine)) * 0.34 * Math.exp(-t / (ring * 0.5));
    const second = Math.sin(2 * w * 1.0004) * 0.1 * Math.exp(-t / (ring * 0.35));
    const x = (body * 0.85 + bell + second) * Math.exp(-t / ring);
    out[i] = Math.tanh(x * 1.15);
  }
  softStart(out, rate, 0.002);
  return finish(out, rate);
}

interface StringOptions { seconds: number; t60: number; damping: number; brightnessHz: number; pick: number; bodyHz: number; seed: number }

/** Corda dedilhada de Karplus-Strong, afinada por um passa-tudo fracionário. */
function string(midi: number, rate: number, o: StringOptions): Samples {
  const f = midiToHz(midi);
  const out = make(o.seconds, rate);
  const period = rate / f - o.damping;
  let size = Math.floor(period);
  let fraction = period - size;
  if (fraction < 0.1) { size -= 1; fraction += 1; }
  const tuning = (1 - fraction) / (1 + fraction);
  const loss = 10 ** (-3 / (o.t60 * f));

  const rnd = noise(o.seed + midi * 131);
  const shape = biquad("lowpass", o.brightnessHz, 0.6, rate);
  const burst = Float32Array.from({ length: size }, () => shape(rnd()));
  const mean = burst.reduce((sum, x) => sum + x, 0) / size;
  const comb = Math.max(1, Math.round(size * o.pick));
  const line = Float32Array.from(burst, (x, i) => x - mean - 0.85 * (burst[(i - comb + size) % size]! - mean));

  let at = 0, previous = 0, apX = 0, apY = 0;
  for (let i = 0; i < out.length; i++) {
    const x = line[at]!;
    out[i] = x;
    const damped = loss * ((1 - o.damping) * x + o.damping * previous);
    previous = x;
    const tuned = tuning * damped + apX - tuning * apY;
    apX = damped; apY = tuned;
    line[at] = tuned;
    at = at + 1 === size ? 0 : at + 1;
  }
  const body = biquad("lowpass", o.bodyHz, 0.7, rate);
  for (let i = 0; i < out.length; i++) out[i] = body(out[i]!);
  softStart(out, rate, 0.0008);
  return finish(out, rate);
}

export const pluck = (midi: number, rate: number): Samples => string(midi, rate, {
  seconds: Math.min(3.2, 3.4 * 2 ** ((52 - midi) / 24)), t60: 3.6 * 2 ** ((52 - midi) / 20), damping: 0.42,
  brightnessHz: 5200, pick: 0.19, bodyHz: 7000, seed: 4001,
});

export function electricBass(midi: number, rate: number): Samples {
  const out = string(midi, rate, { seconds: 3.6, t60: 4.6, damping: 0.5, brightnessHz: 1500, pick: 0.27, bodyHz: 1900, seed: 9173 });
  // A fundamental reforçada segura o baixo em caixas pequenas.
  const step = (TAU * midiToHz(midi)) / rate;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    out[i] = Math.tanh(1.5 * (out[i]! * 0.75 + 0.42 * Math.sin(step * i) * Math.exp(-t / 1.3)));
  }
  softStart(out, rate, 0.002);
  return finish(out, rate);
}

export const TONES: Record<ToneId, (midi: number, rate: number) => Samples> = {
  piano, electric_piano: electricPiano, pluck, bass_electric: electricBass,
};

function softStart(out: Samples, rate: number, seconds: number): void {
  const n = Math.min(out.length, Math.round(rate * seconds));
  for (let i = 0; i < n; i++) out[i]! *= i / n;
}

/** Tom que cai de `from` até `to` Hz, base do bumbo e do tom. */
function sweep(rate: number, seconds: number, from: number, to: number, fall: number, decay: number): Samples {
  const out = make(seconds, rate);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    phase += (TAU * (to + (from - to) * Math.exp(-t / fall))) / rate;
    out[i] = Math.sin(phase) * Math.exp(-t / decay);
  }
  return out;
}

function kick(rate: number): Samples {
  const out = sweep(rate, 0.55, 190, 49, 0.028, 0.15);
  const rnd = noise(17);
  const click = biquad("bandpass", 3200, 0.8, rate);
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    out[i] = Math.tanh(1.7 * out[i]!) + click(rnd()) * 0.55 * Math.exp(-t / 0.004);
  }
  return finish(out, rate, 0.95);
}

function snare(rate: number): Samples {
  const out = make(0.34, rate);
  const rnd = noise(29);
  const wires = biquad("highpass", 1700, 0.7, rate);
  const air = biquad("lowpass", 9500, 0.7, rate);
  let low = 0, high = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    low += (TAU * (182 + 70 * Math.exp(-t / 0.012))) / rate;
    high += (TAU * (331 + 60 * Math.exp(-t / 0.01))) / rate;
    const skin = Math.sin(low) * Math.exp(-t / 0.07) * 0.75 + Math.sin(high) * Math.exp(-t / 0.045) * 0.4;
    out[i] = Math.tanh(1.3 * (skin + air(wires(rnd())) * 0.85 * (0.75 * Math.exp(-t / 0.075) + 0.25 * Math.exp(-t / 0.02))));
  }
  return finish(out, rate, 0.92);
}

/** Seis ondas quadradas fora de harmonia, como nas baterias eletrônicas dos anos 80. */
function hat(rate: number, seconds: number, decay: number): Samples {
  const out = make(seconds, rate);
  const partials = [317, 465, 548, 667, 812, 1130].map((hz) => (hz * 1.55) / rate);
  const rnd = noise(43);
  const first = biquad("highpass", 7200, 0.8, rate);
  const second = biquad("highpass", 6400, 0.7, rate);
  for (let i = 0; i < out.length; i++) {
    let x = 0;
    for (const p of partials) x += (i * p) % 1 < 0.5 ? 1 : -1;
    const t = i / rate;
    out[i] = second(first(x * 0.16 + rnd() * 0.5)) * (0.8 * Math.exp(-t / decay) + 0.2 * Math.exp(-t / 0.006));
  }
  return finish(out, rate, 0.8);
}

function clap(rate: number): Samples {
  const out = make(0.36, rate);
  const rnd = noise(61);
  const band = biquad("bandpass", 1250, 1.1, rate);
  const edge = biquad("highpass", 650, 0.7, rate);
  const hands = [0, 0.011, 0.022];
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    let level = 0;
    for (const h of hands) if (t >= h) level = Math.max(level, Math.exp(-(t - h) / 0.0055));
    if (t >= 0.031) level = Math.max(level, 0.85 * Math.exp(-(t - 0.031) / 0.085));
    out[i] = Math.tanh(3.2 * edge(band(rnd()))) * level;
  }
  return finish(out, rate, 0.9);
}

function tom(rate: number): Samples {
  const out = sweep(rate, 0.6, 205, 108, 0.05, 0.17);
  const rnd = noise(71);
  const skin = biquad("bandpass", 900, 0.9, rate);
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(1.35 * out[i]!) + skin(rnd()) * 0.3 * Math.exp(-i / rate / 0.012);
  return finish(out, rate, 0.92);
}

export const DRUM_TONES: Record<DrumId, (rate: number) => Samples> = {
  kick, snare, clap, tom,
  hihat_closed: (rate) => hat(rate, 0.12, 0.026),
  hihat_open: (rate) => hat(rate, 0.62, 0.2),
};

/** Guarda os sons já calculados. É compartilhado entre o som ao vivo e a exportação. */
const cache = new Map<string, AudioBuffer>();
const CACHE_LIMIT = 160;

/** Um som calculado: nota de um instrumento, ou peça da bateria. */
export type Sound = { tone: ToneId; midi: number; rate: number } | { drum: DrumId; rate: number };
export const soundKey = (sound: Sound): string => ("drum" in sound ? `${sound.drum}/${sound.rate}` : `${sound.tone}/${sound.midi}/${sound.rate}`);
export const renderSound = (sound: Sound): Samples => ("drum" in sound ? DRUM_TONES[sound.drum](sound.rate) : TONES[sound.tone](sound.midi, sound.rate));

export const hasSound = (sound: Sound): boolean => cache.has(soundKey(sound));
export function storeSound(sound: Sound, samples: Samples): AudioBuffer {
  const buffer = new AudioBuffer({ length: samples.length, sampleRate: sound.rate, numberOfChannels: 1 });
  buffer.copyToChannel(samples, 0);
  cache.set(soundKey(sound), buffer);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return buffer;
}

/** O som pronto do cache. Se ninguém o preparou, calcula aqui mesmo, o que segura a tela por alguns milésimos. */
export function soundBuffer(sound: Sound): AudioBuffer {
  const key = soundKey(sound);
  const buffer = cache.get(key);
  if (!buffer) return storeSound(sound, renderSound(sound));
  // Vai para o fim da fila: sai primeiro quem está há mais tempo sem uso.
  cache.delete(key);
  cache.set(key, buffer);
  return buffer;
}
