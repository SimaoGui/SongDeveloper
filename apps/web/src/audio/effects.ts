import { biquad, noise } from "./dsp.ts";

export const dbToGain = (db: number): number => 10 ** (db / 20);

/**
 * 0 = aberto (18 kHz), 1 = bem fechado (300 Hz). A escala é musical, e desce mais rápido no começo:
 * "deixa mais escuro" muda 0,3 por pedido, e o primeiro passo já precisa ser ouvido.
 */
export const darknessToHz = (darkness: number): number => 18_000 * (300 / 18_000) ** (Math.min(1, Math.max(0, darkness)) ** 0.4);

/** Eco em colcheia pontuada, que preenche sem embolar. */
export const echoSeconds = (bpm: number): number => (60 / bpm) * 0.75;

const impulses = new Map<number, AudioBuffer>();

/** Sala calculada: reflexões curtas e uma cauda que perde agudos conforme some. */
function impulse(rate: number): AudioBuffer {
  const known = impulses.get(rate);
  if (known) return known;
  const seconds = 2.1;
  const buffer = new AudioBuffer({ length: Math.round(seconds * rate), sampleRate: rate, numberOfChannels: 2 });
  for (let channel = 0; channel < 2; channel++) {
    const rnd = noise(1009 + channel * 77);
    const data = new Float32Array(buffer.length);
    const bright = biquad("lowpass", 7500, 0.6, rate);
    const dark = biquad("lowpass", 1700, 0.6, rate);
    const cut = biquad("highpass", 220, 0.7, rate);
    const predelay = Math.round(0.014 * rate);
    let energy = 0;
    for (let i = predelay; i < data.length; i++) {
      const t = (i - predelay) / rate;
      const x = rnd();
      const tail = bright(x) * Math.exp(-t / 0.16) + dark(x) * 1.5 * Math.exp(-t / 0.42);
      data[i] = cut(tail) * Math.min(1, t / 0.01) * Math.min(1, (seconds - 0.014 - t) / 0.2);
      energy += data[i]! ** 2;
    }
    for (const [ms, level] of [[17, 0.5], [23, -0.42], [31, 0.36], [41, -0.28], [53, 0.2]] as const) {
      const at = Math.round(((ms + channel * 3.1) / 1000) * rate);
      const peak = level * Math.sqrt(energy) * 0.22;
      data[at]! += peak;
    }
    const scale = 1 / Math.sqrt(energy);
    buffer.copyToChannel(data.map((x) => x * scale), channel);
  }
  impulses.set(rate, buffer);
  return buffer;
}

export function createReverb(ctx: BaseAudioContext, out: AudioNode): AudioNode {
  const convolver = ctx.createConvolver();
  convolver.normalize = false;
  convolver.buffer = impulse(ctx.sampleRate);
  const level = ctx.createGain();
  level.gain.value = 0.9;
  convolver.connect(level).connect(out);
  return convolver;
}

export interface Echo { input: AudioNode; setBpm(bpm: number, at: number | null): void }

/** Pingue-pongue: a primeira repetição de um lado, a segunda do outro. */
export function createEcho(ctx: BaseAudioContext, out: AudioNode): Echo {
  const input = ctx.createGain();
  const left = ctx.createDelay(2);
  const right = ctx.createDelay(2);
  const feedback = ctx.createGain();
  feedback.gain.value = 0.36;
  const tone = ctx.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = 3400;
  const thin = ctx.createBiquadFilter();
  thin.type = "highpass";
  thin.frequency.value = 180;
  const panLeft = ctx.createStereoPanner();
  const panRight = ctx.createStereoPanner();
  panLeft.pan.value = -0.55;
  panRight.pan.value = 0.55;
  const second = ctx.createGain();
  second.gain.value = 0.6;
  input.connect(thin).connect(tone).connect(left);
  left.connect(panLeft).connect(out);
  left.connect(second).connect(right);
  right.connect(panRight).connect(out);
  right.connect(feedback).connect(left);
  return {
    input,
    setBpm: (bpm, at) => {
      for (const { delayTime } of [left, right]) {
        if (at === null) delayTime.value = echoSeconds(bpm);
        else delayTime.setTargetAtTime(echoSeconds(bpm), at, 0.05);
      }
    },
  };
}

/** Os compressores do navegador olham 6 ms à frente e atrasam o som nessa medida. São dois em série. */
export const MASTER_LATENCY = 0.012;

/** Compressor suave, limitador e, por último, uma curva que nunca passa de 0,97. */
export function createMaster(ctx: BaseAudioContext, out: AudioNode): AudioNode {
  const input = ctx.createGain();
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -20; glue.knee.value = 14; glue.ratio.value = 2.2; glue.attack.value = 0.018; glue.release.value = 0.22;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -4; limiter.knee.value = 2; limiter.ratio.value = 20; limiter.attack.value = 0.001; limiter.release.value = 0.09;
  const ceiling = ctx.createWaveShaper();
  ceiling.curve = ceilingCurve();
  input.connect(glue).connect(limiter).connect(ceiling).connect(out);
  return input;
}

export function ceilingCurve(points = 4097): Float32Array<ArrayBuffer> {
  const knee = 0.8, top = 0.97;
  return Float32Array.from({ length: points }, (_, i) => {
    const x = (i / (points - 1)) * 2 - 1;
    const size = Math.abs(x);
    return Math.sign(x) * (size <= knee ? size : knee + (top - knee) * Math.tanh((size - knee) / (top - knee)));
  });
}
