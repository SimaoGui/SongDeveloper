import { midiToHz, timbreOf, TIMBRES, type DrumId, type InstrumentId, type Part, type Song, type TimbreId } from "@songdev/core";
import { Builder, loudness, type NoteOn, type Voice } from "./builder.ts";
import { isKit, type KitId } from "./kits.ts";
import { rateFor } from "./pack.ts";
import { recordedNote } from "./recordings.ts";
import {
  acidBass, brightLead, chipLead, classicBass, classicLead, crystalPad, darkPad, fatBass, metallicLead, movingPad, organ, softLead, subBass, synthStrings, warmPad,
  type Play,
} from "./synths.ts";
import { loopContent } from "./timeline.ts";
import { soundBuffer, type Sound, type ToneId } from "./tones.ts";

type NoteTimbre = Exclude<TimbreId, KitId>;
interface NoteVoice { play: Play; /** Som calculado que a nota usa. */ tone?: ToneId; /** Arquivo de gravações que a nota usa. */ pack?: TimbreId }

/** Quanto mais fraca a nota, menos agudos: é o que o martelo e a unha fazem. */
const touch = (b: Builder, n: NoteOn) => b.filter("lowpass", 900 + midiToHz(n.midi) * 2 + 11_000 * n.velocity ** 2.2, 0.5);

const blow = (b: Builder, n: NoteOn) => b.filter("lowpass", 1500 + midiToHz(n.midi) * 3 + 14_000 * n.velocity ** 1.6, 0.5);

/** Cordas percutidas e dedilhadas: o som pronto decai sozinho, e o abafador entra quando a nota acaba. */
const computed = (tone: ToneId, level: number, damper: number): NoteVoice => ({
  tone,
  play: (b, n) => {
    const source = b.ctx.createBufferSource();
    source.buffer = soundBuffer({ tone, midi: n.midi, rate: b.ctx.sampleRate });
    const end = Math.min(n.time + source.buffer.duration, n.time + n.seconds + damper * 7);
    const amp = b.gain(level * loudness(n.velocity));
    amp.gain.setTargetAtTime(0, n.time + n.seconds, damper);
    source.connect(touch(b, n)).connect(amp).connect(b.gate);
    b.run(source, end);
    return b.finish(end);
  },
});

interface RecordedOptions {
  level: number;
  /** Quanto o som leva para sumir depois da nota, em constante de tempo. */
  release: number;
  /** De qual timbre é o arquivo, quando não é do próprio. */
  from?: TimbreId;
  /** Equalização, em dB. */
  eq?: [type: BiquadFilterType, hz: number, gain: number][];
  /** Duas cópias afastadas em centésimos, como um piano com as cordas fora de afinação. */
  spread?: number;
  /** Sopro, voz ou arco: nota fraca sai mais escura, como quando se sopra com menos força. */
  breath?: boolean;
  /** Vibrato que chega depois do ataque, para gravações que vieram sem ele: vezes por segundo e tamanho em centésimos. */
  vibrato?: [hz: number, cents: number];
}

const recorded = (timbre: NoteTimbre, { level, release, from = timbre, eq = [], spread, breath, vibrato }: RecordedOptions): NoteVoice => ({
  pack: from,
  play: (b, n) => {
    const found = recordedNote(from, n.midi, b.ctx.sampleRate);
    // Ainda carregando, ou sem o arquivo: a nota não falta, sai no sintetizador.
    if (!found) return VOICES[FALLBACK[TIMBRES[timbre].instrument]!].play(b, n);
    const { buffer, loop, held, recording } = found;
    const rate = rateFor(recording, n.midi);
    const off = n.time + n.seconds;
    const amp = b.gain(level * recording.gain * loudness(n.velocity));
    // O trecho repetido fica parado no volume em que começou; daqui em diante a queda natural é feita à mão.
    if (loop && !held && loop.start / rate < n.seconds) amp.gain.setTargetAtTime(0, n.time + loop.start / rate, 1 / Math.max(0.05, recording.slope * rate));
    amp.gain.setTargetAtTime(0, off, release);
    const end = loop ? off + release * 7 : Math.min(n.time + buffer.duration / rate, off + release * 7);

    const chain: AudioNode[] = [
      ...(held ? (breath ? [blow(b, n)] : []) : [touch(b, n)]),
      ...eq.map(([type, hz, gain]) => b.filter(type, hz, 0.7, gain)),
      amp,
    ];
    const wave = vibrato && n.seconds > VIBRATO.after ? waver(b, vibrato, end) : null;
    for (const cents of spread ? [-spread, spread] : [0]) {
      const source = b.ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = rate * 2 ** (cents / 1200);
      if (loop) { source.loop = true; source.loopStart = loop.start; source.loopEnd = loop.end; }
      wave?.connect(source.detune);
      source.connect(chain[0]!);
      b.run(source, end);
    }
    chain.reduce((a, node) => a.connect(node));
    amp.connect(b.gate);
    return b.finish(end);
  },
});

const VIBRATO = { after: 0.35, rise: 0.35 };
/** Como um solista: a nota começa reta e o vibrato entra aos poucos. */
function waver(b: Builder, [hz, cents]: [number, number], end: number): GainNode {
  const depth = b.gain(0);
  depth.gain.setValueAtTime(0, b.start + VIBRATO.after);
  depth.gain.linearRampToValueAtTime(cents, b.start + VIBRATO.after + VIBRATO.rise);
  b.osc("sine", hz, end).connect(depth);
  return depth;
}

/** O sintetizador que segura as notas enquanto a gravação não chega. */
const FALLBACK: Partial<Record<InstrumentId, NoteTimbre>> = {
  piano: "synth_piano", electric_piano: "synth_keys", organ: "synth_organ", pluck: "synth_pluck", synth_pad: "warm_pad", strings: "synth_strings", bass_electric: "synth_electric_bass",
  voices: "warm_pad", flute: "soft_lead", saxophone: "classic_lead", brass: "classic_lead", woodwinds: "soft_lead",
};

/** Os números de volume foram medidos no navegador: todo timbre soa parecido no mesmo volume. */
const VOICES: Record<NoteTimbre, NoteVoice> = {
  grand_piano: recorded("grand_piano", { level: 2.02, release: 0.09 }),
  bright_piano: recorded("bright_piano", { level: 1.89, release: 0.08, from: "grand_piano", eq: [["lowshelf", 250, -5], ["highshelf", 2200, 9]] }),
  upright_piano: recorded("upright_piano", { level: 2.03, release: 0.08 }),
  bar_piano: recorded("bar_piano", { level: 1.34, release: 0.07, from: "upright_piano", spread: 9, eq: [["lowshelf", 250, -4], ["peaking", 1800, 4]] }),
  electric_grand: recorded("electric_grand", { level: 1.43, release: 0.08 }),
  synth_piano: computed("piano", 0.53, 0.09),

  ep_70s: recorded("ep_70s", { level: 2.09, release: 0.07 }),
  wurlitzer: recorded("wurlitzer", { level: 1.47, release: 0.07 }),
  ep_80s: recorded("ep_80s", { level: 2.06, release: 0.08 }),
  clavinet: recorded("clavinet", { level: 1.79, release: 0.03 }),
  harpsichord: recorded("harpsichord", { level: 2.08, release: 0.06 }),
  celesta: recorded("celesta", { level: 1.98, release: 0.25 }),
  synth_keys: computed("electric_piano", 0.272, 0.07),

  jazz_organ: recorded("jazz_organ", { level: 1.85, release: 0.02 }),
  rock_organ: recorded("rock_organ", { level: 1.84, release: 0.025 }),
  church_organ: recorded("church_organ", { level: 1.82, release: 0.22 }),
  accordion: recorded("accordion", { level: 1.72, release: 0.05 }),
  synth_organ: { play: organ(0.216) },

  nylon_guitar: recorded("nylon_guitar", { level: 2.05, release: 0.1 }),
  steel_guitar: recorded("steel_guitar", { level: 2.05, release: 0.1 }),
  clean_guitar: recorded("clean_guitar", { level: 1.42, release: 0.08 }),
  jazz_guitar: recorded("jazz_guitar", { level: 2, release: 0.09 }),
  muted_guitar: recorded("muted_guitar", { level: 1.75, release: 0.05 }),
  distortion_guitar: recorded("distortion_guitar", { level: 2.31, release: 0.05 }),
  harp: recorded("harp", { level: 2.04, release: 0.4 }),
  kalimba: recorded("kalimba", { level: 1.36, release: 0.3 }),
  synth_pluck: computed("pluck", 0.465, 0.16),

  classic_lead: { play: classicLead(0.163) },
  chip_lead: { play: chipLead(0.487) },
  soft_lead: { play: softLead(0.216) },
  bright_lead: { play: brightLead(0.115) },
  metallic_lead: { play: metallicLead(0.15) },

  warm_pad: { play: warmPad(0.115) },
  crystal_pad: { play: crystalPad(0.112) },
  dark_pad: { play: darkPad(0.113) },
  choir: recorded("choir", { level: 1.42, release: 0.35, from: "mixed_choir", eq: [["highshelf", 2600, -9]] }),
  moving_pad: { play: movingPad(0.0985) },

  orchestra: recorded("orchestra", { level: 1.52, release: 0.18, breath: true }),
  violin: recorded("violin", { level: 1.2, release: 0.1, breath: true }),
  cello: recorded("cello", { level: 1.22, release: 0.11, breath: true, vibrato: [5.3, 12] }),
  pizzicato: recorded("pizzicato", { level: 1.51, release: 0.25 }),
  tremolo_strings: recorded("tremolo_strings", { level: 1.51, release: 0.14, breath: true }),
  synth_strings: { play: synthStrings(0.139) },

  mixed_choir: recorded("mixed_choir", { level: 1.55, release: 0.22, breath: true }),
  women_choir: recorded("women_choir", { level: 1.58, release: 0.22, breath: true }),
  men_choir: recorded("men_choir", { level: 1.53, release: 0.22, breath: true }),
  uh_choir: recorded("uh_choir", { level: 1.57, release: 0.24, breath: true }),
  gospel_choir: recorded("gospel_choir", { level: 1.51, release: 0.2, breath: true }),

  concert_flute: recorded("concert_flute", { level: 1.2, release: 0.07, breath: true }),
  plain_flute: recorded("plain_flute", { level: 1.2, release: 0.07, breath: true }),
  recorder: recorded("recorder", { level: 1.2, release: 0.05, breath: true }),
  pan_flute: recorded("pan_flute", { level: 1.7, release: 0.08, breath: true }),
  ocarina: recorded("ocarina", { level: 1.21, release: 0.06, breath: true }),
  piccolo: recorded("piccolo", { level: 1.24, release: 0.06, breath: true }),

  alto_sax: recorded("alto_sax", { level: 1.2, release: 0.05, breath: true, vibrato: [5.2, 13] }),
  tenor_sax: recorded("tenor_sax", { level: 1.2, release: 0.05, breath: true, vibrato: [4.9, 13] }),
  soft_tenor_sax: recorded("soft_tenor_sax", { level: 1.2, release: 0.07, breath: true }),
  soprano_sax: recorded("soprano_sax", { level: 1.2, release: 0.05, breath: true, vibrato: [5.4, 13] }),
  baritone_sax: recorded("baritone_sax", { level: 1.2, release: 0.05, breath: true, vibrato: [4.7, 9] }),

  brass_section: recorded("brass_section", { level: 1.6, release: 0.08, breath: true }),
  trumpet: recorded("trumpet", { level: 1.2, release: 0.06, breath: true }),
  muted_trumpet: recorded("muted_trumpet", { level: 1.23, release: 0.06, breath: true }),
  trombone: recorded("trombone", { level: 1.22, release: 0.07, breath: true, vibrato: [4.8, 6] }),
  french_horn: recorded("french_horn", { level: 1.71, release: 0.1, breath: true }),
  tuba: recorded("tuba", { level: 1.2, release: 0.07, breath: true }),

  clarinet: recorded("clarinet", { level: 1.21, release: 0.06, breath: true }),
  oboe: recorded("oboe", { level: 1.2, release: 0.06, breath: true }),
  english_horn: recorded("english_horn", { level: 1.84, release: 0.06, breath: true }),
  bassoon: recorded("bassoon", { level: 1.2, release: 0.06, breath: true }),
  harmonica: recorded("harmonica", { level: 1.2, release: 0.05, breath: true }),

  classic_bass: { play: classicBass(0.193) },
  sub_bass: { play: subBass(0.339) },
  acid_bass: { play: acidBass(0.291) },
  fat_bass: { play: fatBass(0.208) },

  finger_bass: recorded("finger_bass", { level: 1.87, release: 0.045 }),
  pick_bass: recorded("pick_bass", { level: 2.57, release: 0.04 }),
  slap_bass: recorded("slap_bass", { level: 2.68, release: 0.04 }),
  fretless_bass: recorded("fretless_bass", { level: 2.57, release: 0.06 }),
  upright_bass: recorded("upright_bass", { level: 1.91, release: 0.07 }),
  synth_electric_bass: computed("bass_electric", 0.435, 0.045),
};

/** Peça por peça, para o bumbo, a caixa e os pratos guardarem a mesma proporção em todas as baterias. */
const KIT_LEVEL: Record<KitId, Record<DrumId, number>> = {
  classic_kit: { kick: 0.961, snare: 0.729, hihat_closed: 0.447, hihat_open: 0.312, clap: 0.653, tom: 0.663 },
  kit_808: { kick: 0.718, snare: 0.946, hihat_closed: 1.02, hihat_open: 0.647, clap: 0.712, tom: 0.588 },
  dance_kit: { kick: 0.84, snare: 0.412, hihat_closed: 0.512, hihat_open: 0.368, clap: 0.477, tom: 0.546 },
  acoustic_kit: { kick: 1.4, snare: 0.76, hihat_closed: 0.427, hihat_open: 0.275, clap: 1.09, tom: 0.76 },
  lofi_kit: { kick: 0.876, snare: 0.804, hihat_closed: 0.531, hihat_open: 0.387, clap: 1.06, tom: 0.727 },
  rock_kit: { kick: 1.03, snare: 0.488, hihat_closed: 0.336, hihat_open: 0.232, clap: 0.794, tom: 0.644 },
};

export function playNote(ctx: BaseAudioContext, out: AudioNode, timbre: TimbreId, n: NoteOn): Voice | null {
  return isKit(timbre) ? null : VOICES[timbre].play(new Builder(ctx, out, n.time), n);
}

export function playDrum(ctx: BaseAudioContext, out: AudioNode, kit: TimbreId, drum: DrumId, time: number, velocity: number): Voice | null {
  if (!isKit(kit)) return null;
  const b = new Builder(ctx, out, time);
  const source = ctx.createBufferSource();
  source.buffer = soundBuffer({ kit, drum, rate: ctx.sampleRate });
  const amp = b.gain(KIT_LEVEL[kit][drum] * loudness(velocity));
  source.connect(amp).connect(b.gate);
  const end = time + source.buffer.duration;
  b.run(source, end);
  return b.finish(end, drum);
}

/** O que precisa estar pronto antes de uma nota tocar: um som calculado, uma gravação, ou os dois. */
export interface Need { sound?: Sound; recording?: { timbre: TimbreId; midi: number; rate: number } }
export function needOf(timbre: TimbreId, { midi, drum }: { midi: number | null; drum: DrumId | null }, rate: number): Need {
  if (isKit(timbre)) return drum ? { sound: { kit: timbre, drum, rate } } : {};
  if (midi === null) return {};
  const { tone, pack } = VOICES[timbre];
  // No timbre gravado, o som calculado é o do sintetizador que o substitui.
  const spare = tone ?? (pack && VOICES[FALLBACK[TIMBRES[timbre].instrument]!].tone);
  return { ...(spare && { sound: { tone: spare, midi, rate } }), ...(pack && { recording: { timbre: pack, midi, rate } }) };
}

/** Tudo o que estas partes vão pedir ao tocar o loop da música. */
export const needsOf = (parts: readonly Part[], song: Song, rate: number): Need[] =>
  [...loopContent({ ...song, parts: [...parts] }).lanes].flatMap(([id, events]) => {
    const timbre = timbreOf(parts.find((p) => p.id === id)!);
    return events.map((event) => needOf(timbre, event, rate));
  });
