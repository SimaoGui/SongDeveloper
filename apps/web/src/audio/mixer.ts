import { isAudible, type InstrumentId, type Part, type Song } from "@songdev/core";
import { createEcho, createMaster, createReverb, darknessToHz, dbToGain, type Echo } from "./effects.ts";
import type { ScheduledEvent } from "./timeline.ts";
import { playDrum, playNote, type NoteOn, type Voice } from "./voices.ts";

/** Som gravado opcional. Devolve null quando não há gravação pronta, e então toca o sintetizador. */
export interface SampleSource { play(instrument: InstrumentId, partId: string, out: AudioNode, note: NoteOn): Voice | null; release(partId: string): void }

export type Mix = Pick<Part, "volumeDb" | "darkness" | "reverb" | "echo">;

/** Lugar fixo de cada instrumento no estéreo. Graves e bateria ficam no centro. */
const PLACE: Record<InstrumentId, number> = {
  piano: -0.16, electric_piano: 0.16, organ: -0.2, pluck: 0.26, synth_lead: 0.08, synth_pad: 0, strings: 0,
  bass_synth: 0, bass_electric: 0, drum_kit: 0,
};
const RAMP = 0.018;

class Channel {
  readonly input: GainNode;
  voices: Voice[] = [];
  readonly #tone: BiquadFilterNode;
  readonly #level: GainNode;
  readonly #pan: StereoPannerNode;
  readonly #reverb: GainNode;
  readonly #echo: GainNode;
  #fresh = true;

  constructor(readonly ctx: BaseAudioContext, master: AudioNode, reverb: AudioNode, echo: AudioNode) {
    this.input = ctx.createGain();
    this.#tone = ctx.createBiquadFilter();
    this.#tone.type = "lowpass";
    this.#tone.Q.value = 0.5;
    this.#level = ctx.createGain();
    this.#pan = ctx.createStereoPanner();
    this.#reverb = ctx.createGain();
    this.#echo = ctx.createGain();
    this.input.connect(this.#tone).connect(this.#level).connect(this.#pan).connect(master);
    this.#pan.connect(this.#reverb).connect(reverb);
    this.#pan.connect(this.#echo).connect(echo);
  }

  apply(instrument: InstrumentId, mix: Mix, audible: boolean): void {
    this.#set(this.#level.gain, audible ? dbToGain(mix.volumeDb) : 0);
    this.#set(this.#tone.frequency, Math.min(darknessToHz(mix.darkness), this.ctx.sampleRate * 0.45));
    this.#set(this.#pan.pan, PLACE[instrument]);
    this.#set(this.#reverb.gain, mix.reverb ** 1.3);
    this.#set(this.#echo.gain, mix.echo ** 1.2 * 0.8);
    this.#fresh = false;
  }

  /** O primeiro valor entra direto; os seguintes deslizam, para não estalar. */
  #set(param: AudioParam, value: number): void {
    if (this.#fresh) param.value = value;
    else param.setTargetAtTime(value, this.ctx.currentTime, RAMP);
  }

  close(): void {
    this.#level.gain.setTargetAtTime(0, this.ctx.currentTime, RAMP);
    for (const voice of this.voices) voice.kill(this.ctx.currentTime + 0.1);
    this.voices = [];
    if (this.ctx instanceof AudioContext) setTimeout(() => { this.#pan.disconnect(); this.input.disconnect(); }, 400);
  }
}

/** Mesa de som. Funciona igual ao vivo e em OfflineAudioContext. */
export class Mixer {
  readonly #master: AudioNode;
  readonly #reverb: AudioNode;
  readonly #echo: Echo;
  readonly #channels = new Map<string, Channel>();
  #song: Song | null = null;
  #bpm: number | null = null;
  samples: SampleSource | null = null;

  constructor(readonly ctx: BaseAudioContext, out: AudioNode) {
    this.#master = createMaster(ctx, out);
    this.#reverb = createReverb(ctx, this.#master);
    this.#echo = createEcho(ctx, this.#master);
  }

  sync(song: Song): void {
    this.#song = song;
    if (song.bpm !== this.#bpm) this.#echo.setBpm(song.bpm, this.#bpm === null ? null : this.ctx.currentTime);
    this.#bpm = song.bpm;
    const alive = new Set(song.parts.map((p) => p.id));
    for (const [id, channel] of this.#channels) {
      if (alive.has(id)) continue;
      channel.close();
      this.samples?.release(id);
      this.#channels.delete(id);
    }
    for (const part of song.parts) {
      let channel = this.#channels.get(part.id);
      if (!channel) this.#channels.set(part.id, channel = new Channel(this.ctx, this.#master, this.#reverb, this.#echo.input));
      channel.apply(part.instrument, part, isAudible(part, song));
    }
  }

  /** Ouvir um controle enquanto ele é arrastado, sem mudar a música. */
  preview(partId: string, mix: Partial<Mix>): void {
    const part = this.#song?.parts.find((p) => p.id === partId);
    if (part) this.#channels.get(partId)?.apply(part.instrument, { ...part, ...mix }, isAudible(part, this.#song!));
  }

  play(event: ScheduledEvent): void {
    const part = this.#song?.parts.find((p) => p.id === event.partId);
    const channel = this.#channels.get(event.partId);
    if (!part || !channel) return;
    channel.voices = channel.voices.filter((v) => v.end > this.ctx.currentTime);
    if (event.drum) {
      // O chimbal fechado abafa o aberto que ainda estiver soando.
      if (event.drum === "hihat_closed") for (const v of channel.voices) if (v.drum === "hihat_open" && v.start < event.time - 0.001) v.kill(event.time);
      if (part.instrument === "drum_kit") channel.voices.push(playDrum(this.ctx, channel.input, event.drum, event.time, event.velocity));
    } else if (event.midi !== null && part.instrument !== "drum_kit") {
      const note = { midi: event.midi, velocity: event.velocity, time: event.time, seconds: event.seconds };
      channel.voices.push(this.samples?.play(part.instrument, part.id, channel.input, note) ?? playNote(this.ctx, channel.input, part.instrument, note));
    }
  }

  /** Cala tudo, inclusive o que já estava agendado. */
  silence(): void {
    for (const channel of this.#channels.values()) {
      for (const voice of channel.voices) voice.kill(this.ctx.currentTime);
      channel.voices = [];
    }
  }
}
