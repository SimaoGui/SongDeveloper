import { loopBeats, type Part, type Song } from "@songdev/core";
import { dbToGain, MASTER_LATENCY } from "./effects.ts";
import { Metronome } from "./metronome.ts";
import { Mixer, type Mix, type SampleSource } from "./mixer.ts";
import { prepareSounds } from "./prepare.ts";
import { createTicker, type Ticker } from "./ticker.ts";
import { loopContent, Timeline, type Position } from "./timeline.ts";
import type { Sound } from "./tones.ts";
import { soundOf } from "./voices.ts";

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
/** Quanto o Tocar espera por sons ainda não calculados, antes de começar assim mesmo. */
const PATIENCE_MS = 300;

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
  /** Cresce a cada play e pause: um play que ainda esperava o áudio acordar perde a vez. */
  #turn = 0;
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
    if (part) void this.#joinNow(part);
  }

  /** A prévia entra no ponto em que o loop está; só as partes de verdade esperam a próxima volta. */
  async #joinNow(part: Part): Promise<void> {
    await prepareSounds(this.#sounds([part]));
    if (this.#extra === part) this.#timeline?.setLane(part.id, loopContent(this.#heard).lanes.get(part.id) ?? []);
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
    this.#resumeAt %= loopBeats(song);
    this.mixer.sync(this.#with(this.#extra ?? this.#leaving));
    const before = this.#signatures;
    this.#signatures = new Map(song.parts.map((p) => [p.id, JSON.stringify([p.notes, p.hits, song.loopBars])]));
    void prepareSounds(this.#sounds(song.parts));
    if (!this.#timeline) { this.#pending = new Set(); return; }
    this.#timeline.drop([...before.keys()].filter((id) => !this.#signatures.has(id) && id !== this.#leaving?.id));
    this.#timeline.setBpm(song.bpm);
    this.#timeline.queue(loopContent(song));
    const changed = [...this.#signatures].filter(([id, signature]) => before.get(id) !== signature).map(([id]) => id);
    this.#pending = new Set([...this.#pending, ...changed].filter((id) => this.#signatures.has(id)));
    this.#changed();
  }

  /** Os sons calculados que estas partes usam. */
  #sounds(parts: readonly Part[]): Sound[] {
    return [...loopContent({ ...this.#song, parts: [...parts] }).lanes].flatMap(([id, events]) => {
      const { instrument } = parts.find((p) => p.id === id)!;
      return events.map((event) => soundOf(instrument, event, this.ctx.sampleRate)).filter((sound) => sound !== null);
    });
  }

  preview(partId: string, mix: Partial<Mix>): void { this.mixer.preview(partId, mix); }

  /** Toca uma nota avulsa com o som da parte, para conferir uma correção. */
  async audition(partId: string, midi: number): Promise<void> {
    await this.ctx.resume();
    this.mixer.play({ partId, midi, drum: null, velocity: 0.85, startBeat: 0, beats: 0, time: this.ctx.currentTime + 0.01, seconds: 0.45 });
  }

  duck(level: Duck): void {
    this.#music.gain.setTargetAtTime(DUCK_GAIN[level], this.ctx.currentTime, level === "none" ? 0.12 : 0.05);
  }

  async play({ from, countIn = 0, until, onEnd }: PlayOptions = {}): Promise<void> {
    const turn = ++this.#turn;
    const ready = prepareSounds(this.#sounds(this.#heard.parts));
    await this.ctx.resume();
    await Promise.race([ready, new Promise((done) => setTimeout(done, PATIENCE_MS))]);
    if (turn !== this.#turn) return;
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
    this.#turn++;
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
  positionHeardAt(contextTime: number): Position | null { return this.scheduledPositionAt(contextTime - this.outputDelay); }
  /** Posição do loop em um instante agendado, sem descontar o atraso da saída. */
  scheduledPositionAt(contextTime: number): Position | null {
    const position = this.#timeline?.positionAt(contextTime);
    if (!position) return null;
    // Logo depois de encurtar o loop, a volta antiga ainda é mais longa que o que está na tela.
    const beats = loopBeats(this.#song);
    return position.beat < beats ? position : { ...position, beat: position.beat % beats };
  }
  timeOf(absoluteBeat: number): number | null { return this.#timeline?.timeOf(absoluteBeat) ?? null; }
  get restingBeat(): number { return this.#resumeAt; }

  dispose(): void {
    this.#turn++;
    this.#halt();
    this.#ticker.dispose();
    this.#metronome.disconnect();
    this.#listeners.clear();
    this.#music.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
    setTimeout(() => this.#music.disconnect(), 300);
  }
}
