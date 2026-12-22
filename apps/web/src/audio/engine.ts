import { loopBeats, type Part, type Song } from "@songdev/core";
import { dbToGain, MASTER_LATENCY } from "./effects.ts";
import { Metronome } from "./metronome.ts";
import { Mixer, type Mix, type SampleSource } from "./mixer.ts";
import { createTicker, type Ticker } from "./ticker.ts";
import { loopContent, Timeline, type Position } from "./timeline.ts";
import { warmUp } from "./voices.ts";

/** Quanto a música abaixa enquanto alguém usa o microfone. */
export type Duck = "none" | "singing" | "speaking";
const DUCK_GAIN: Record<Duck, number> = { none: 1, singing: dbToGain(-9), speaking: dbToGain(-26) };

export interface PlayOptions {
  from?: number;
  /** Batidas de contagem antes do tempo 0. */
  countIn?: number;
  /** Para sozinho depois desta batida, contada desde o começo. */
  until?: number;
  onEnd?: () => void;
}

const HORIZON = 0.15;
/** Em segundo plano o navegador pode atrasar a página; agendar mais longe evita buracos. */
const HIDDEN_HORIZON = 1;
const LATE_LIMIT = 0.06;
const LEAD = 0.07;

/** Toca a música em tempo real. A tela pergunta a posição; ninguém conta batidas por fora. */
export class Engine {
  readonly mixer: Mixer;
  readonly #metronome: Metronome;
  readonly #music: GainNode;
  readonly #ticker: Ticker;
  readonly #listeners = new Set<() => void>();
  #song: Song;
  #extra: Part | null = null;
  /** Prévia aceita: some só quando a parte definitiva entrar. */
  #leaving: Part | null = null;
  #timeline: Timeline | null = null;
  #resumeAt = 0;
  #limit: { beat: number; onEnd: (() => void) | undefined } | null = null;
  #pending = new Set<string>();
  #signatures = new Map<string, string>();
  #warm = 0;
  /** Cliques pedidos pela pessoa. */
  metronome = false;
  /** Cliques obrigatórios enquanto alguém canta sem bateria para se guiar. */
  guide = false;

  constructor(readonly ctx: AudioContext, song: Song) {
    this.#music = ctx.createGain();
    this.#music.connect(ctx.destination);
    this.mixer = new Mixer(ctx, this.#music);
    this.#metronome = new Metronome(ctx, ctx.destination);
    this.#ticker = createTicker(() => this.#tick());
    this.#song = song;
    this.setSong(song);
  }

  get playing(): boolean { return this.#timeline !== null; }
  /** Partes com notas novas que ainda vão entrar, na próxima volta. */
  get pending(): ReadonlySet<string> { return this.#pending; }
  subscribe(listener: () => void): () => void { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }
  #changed(): void { for (const listener of this.#listeners) listener(); }

  setSamples(samples: SampleSource | null): void { this.mixer.samples = samples; }

  setSong(song: Song): void {
    this.#song = song;
    this.#apply();
  }

  /** Parte provisória, ouvida antes de entrar na música. */
  setPreview(part: Part | null): void {
    this.#extra = part;
    this.#leaving = null;
    this.#apply();
  }

  retirePreview(): void {
    this.#leaving = this.playing ? this.#extra : null;
    this.#extra = null;
    this.#apply();
  }

  #with(extra: Part | null): Song {
    if (!extra) return this.#song;
    const solo = this.#song.parts.some((p) => p.solo);
    return { ...this.#song, parts: [...this.#song.parts, { ...extra, solo }] };
  }
  get #heard(): Song { return this.#with(this.#extra); }

  #apply(): void {
    const song = this.#heard;
    this.mixer.sync(this.#with(this.#extra ?? this.#leaving));
    const before = this.#signatures;
    this.#signatures = new Map(song.parts.map((p) => [p.id, JSON.stringify([p.notes, p.hits, song.loopBars])]));
    this.#warmUp(song);
    if (!this.#timeline) { this.#pending = new Set(); return; }
    this.#timeline.drop([...before.keys()].filter((id) => !this.#signatures.has(id) && id !== this.#leaving?.id));
    this.#timeline.setBpm(song.bpm);
    this.#timeline.queue(loopContent(song));
    const changed = [...this.#signatures].filter(([id, signature]) => before.get(id) !== signature).map(([id]) => id);
    this.#pending = new Set([...this.#pending, ...changed].filter((id) => this.#signatures.has(id)));
    this.#changed();
  }

  /** Um som por vez, nos intervalos, para não travar a tela. */
  #warmUp(song: Song): void {
    const turn = ++this.#warm;
    const seen = new Set<string>();
    const jobs = song.parts.flatMap((p) => [
      ...p.hits.map((h) => ({ instrument: p.instrument, midi: null, drum: h.drum })),
      ...(loopContent({ ...song, parts: [p] }).lanes.get(p.id) ?? []).filter((e) => e.midi !== null).map((e) => ({ instrument: p.instrument, midi: e.midi, drum: null })),
    ]).filter((job) => { const key = `${job.instrument}/${job.midi}/${job.drum}`; return !seen.has(key) && seen.add(key); });
    const next = () => {
      const job = jobs.shift();
      if (!job || turn !== this.#warm) return;
      warmUp(job.instrument, job, this.ctx.sampleRate);
      setTimeout(next);
    };
    setTimeout(next);
  }

  preview(partId: string, mix: Partial<Mix>): void { this.mixer.preview(partId, mix); }

  duck(level: Duck): void {
    this.#music.gain.setTargetAtTime(DUCK_GAIN[level], this.ctx.currentTime, level === "none" ? 0.12 : 0.05);
  }

  async play({ from, countIn = 0, until, onEnd }: PlayOptions = {}): Promise<void> {
    await this.ctx.resume();
    this.#halt();
    const start = countIn > 0 ? -countIn : (from ?? this.#resumeAt) % loopBeats(this.#song);
    this.#limit = until === undefined ? null : { beat: until, onEnd };
    this.#timeline = new Timeline({ time: this.ctx.currentTime + LEAD, beat: start, bpm: this.#song.bpm }, loopContent(this.#heard));
    this.#pending = new Set();
    this.#ticker.start();
    this.#tick();
    this.#changed();
  }

  restart(): Promise<void> { return this.play({ from: 0 }); }

  pause(): void {
    if (!this.#timeline) return;
    this.#resumeAt = Math.max(0, this.position()?.beat ?? 0);
    this.#halt();
    this.#changed();
  }

  rewind(): void { this.#resumeAt = 0; this.#changed(); }

  #halt(): void {
    this.#leaving = null;
    this.#timeline = null;
    this.#limit = null;
    this.#ticker.stop();
    this.mixer.silence();
    this.#metronome.silence();
  }

  #tick(): void {
    const timeline = this.#timeline;
    if (!timeline) return;
    const now = this.ctx.currentTime;
    const { beat = Infinity, onEnd } = this.#limit ?? {};
    if (timeline.absoluteBeatAt(now - MASTER_LATENCY) > beat) {
      this.pause();
      this.#resumeAt = 0;
      onEnd?.();
      return;
    }
    let until = now + (document.hidden ? HIDDEN_HORIZON : HORIZON);
    if (beat !== Infinity) until = Math.min(until, timeline.timeOf(beat));
    const { events, clicks } = timeline.advance(until, now - LATE_LIMIT);
    for (const event of events) this.mixer.play(event);
    for (const click of clicks) if (click.countIn || this.metronome || this.guide) this.#metronome.click(click);
    if (timeline.hasPending) return;
    if (this.#leaving) { this.#leaving = null; this.mixer.sync(this.#heard); }
    if (this.#pending.size > 0) { this.#pending = new Set(); this.#changed(); }
  }

  /** Atraso entre agendar um som e ele chegar ao ouvido. */
  get outputDelay(): number { return MASTER_LATENCY + (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0); }

  /** O que está soando agora. */
  position(): Position | null { return this.positionHeardAt(this.ctx.currentTime); }
  positionHeardAt(contextTime: number): Position | null { return this.#timeline?.positionAt(contextTime - this.outputDelay) ?? null; }
  /** Posição do loop em um instante agendado, sem descontar o atraso da saída. */
  scheduledPositionAt(contextTime: number): Position | null { return this.#timeline?.positionAt(contextTime) ?? null; }
  timeOf(absoluteBeat: number): number | null { return this.#timeline?.timeOf(absoluteBeat) ?? null; }
  get restingBeat(): number { return this.#resumeAt; }

  dispose(): void {
    this.#halt();
    this.#listeners.clear();
    this.#music.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
    setTimeout(() => this.#music.disconnect(), 300);
  }
}
