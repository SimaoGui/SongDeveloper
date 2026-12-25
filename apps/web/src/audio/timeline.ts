import { BEATS_PER_BAR, loopBeats, pitchToMidi, type DrumId, type Part, type Song } from "@songdev/core";

/**
 * Matemática do loop, sem Web Audio.
 * Cada horário sai de uma âncora (instante, batida, bpm). Nada é somado volta a volta,
 * então o erro não cresce com o tempo.
 */
export interface Tempo { time: number; beat: number; bpm: number }
export const beatAt = (t: Tempo, time: number): number => t.beat + ((time - t.time) * t.bpm) / 60;
export const timeAt = (t: Tempo, beat: number): number => t.time + ((beat - t.beat) * 60) / t.bpm;

export interface PartEvent {
  startBeat: number; beats: number; velocity: number; midi: number | null; drum: DrumId | null;
  /** Quantas batidas da mesma peça vieram antes no loop. */
  nth: number;
}
export interface LoopContent { beats: number; lanes: ReadonlyMap<string, readonly PartEvent[]> }

export interface ScheduledEvent extends PartEvent { partId: string; time: number; seconds: number }
export interface Click { time: number; accent: boolean; countIn: boolean }
export interface Batch { events: ScheduledEvent[]; clicks: Click[] }

/** Onde o loop está. beat é negativo durante a contagem de entrada. */
export interface Position { beat: number; loopBeats: number; pass: number }

function partEvents(part: Pick<Part, "notes" | "hits">): PartEvent[] {
  const played = new Map<DrumId, number>();
  return [
    ...part.notes.map((n) => ({ startBeat: n.startBeat, beats: n.beats, velocity: n.velocity, midi: pitchToMidi(n.pitch), drum: null, nth: 0 })),
    ...part.hits.toSorted((a, b) => a.startBeat - b.startBeat).map((h) => {
      const nth = played.get(h.drum) ?? 0;
      played.set(h.drum, nth + 1);
      return { startBeat: h.startBeat, beats: 0.25, velocity: h.velocity, midi: null, drum: h.drum, nth };
    }),
  ].sort((a, b) => a.startBeat - b.startBeat);
}

export function loopContent(song: Song): LoopContent {
  const beats = loopBeats(song);
  return { beats, lanes: new Map(song.parts.map((p) => [p.id, partEvents(p).filter((e) => e.startBeat < beats)])) };
}

interface Pass { start: number; beats: number; index: number }
const KEEP = 16;
/** Quem começa no meio de uma nota ouve o resto dela, a menos que falte só isto, em batidas. */
const SHORTEST_REST = 0.25;

export class Timeline {
  /** Mudanças de andamento valem a partir do que ainda não foi agendado; por isso guardamos as anteriores. */
  #tempos: Tempo[];
  #passes: Pass[];
  #content: LoopContent;
  #next: LoopContent | null = null;
  #cursor: number;
  /** De onde a música começou, até as notas que já vinham soando ali entrarem. */
  #joinAt: number | null;

  constructor(start: Tempo, content: LoopContent) {
    this.#tempos = [start];
    this.#content = content;
    this.#cursor = start.beat;
    this.#joinAt = start.beat > 0 ? start.beat : null;
    this.#passes = [{ start: 0, beats: content.beats, index: 0 }];
  }

  get #tempo(): Tempo { return this.#tempos.at(-1)!; }
  get #pass(): Pass { return this.#passes.at(-1)!; }
  get hasPending(): boolean { return this.#next !== null; }

  /** As notas novas entram no começo da próxima volta. */
  queue(content: LoopContent): void {
    this.#next = content;
    const pass = this.#pass;
    if (content.beats >= pass.beats) return;
    // Um loop encurtado não espera a volta antiga inteira: a virada é no próximo múltiplo do tamanho novo.
    const beats = Math.max(1, Math.ceil((this.#cursor - pass.start) / content.beats)) * content.beats;
    if (beats < pass.beats) this.#passes = [...this.#passes.slice(0, -1), { ...pass, beats }];
  }

  /** Troca as notas de uma parte já nesta volta. Vale para o que ainda não foi agendado. */
  setLane(partId: string, events: readonly PartEvent[]): void {
    this.#content = { ...this.#content, lanes: new Map([...this.#content.lanes, [partId, events]]) };
  }

  /** Uma parte apagada para já; não espera a volta acabar. */
  drop(partIds: readonly string[]): void {
    if (partIds.length === 0) return;
    this.#content = { ...this.#content, lanes: new Map([...this.#content.lanes].filter(([id]) => !partIds.includes(id))) };
  }

  setBpm(bpm: number): void {
    if (bpm === this.#tempo.bpm) return;
    const beat = this.#cursor;
    this.#tempos = [...this.#tempos, { time: timeAt(this.#tempo, beat), beat, bpm }].slice(-KEEP);
  }

  /**
   * Agenda tudo que começa antes de `until`. Cada evento sai exatamente uma vez.
   * O que ficou para trás de `notBefore` (o computador travou) é descartado, em vez de tocar amontoado.
   */
  advance(until: number, notBefore = -Infinity): Batch {
    const batch: Batch = { events: [], clicks: [] };
    const tempo = this.#tempo;
    const end = beatAt(tempo, until);
    while (this.#cursor < end) {
      const pass = this.#pass;
      const from = this.#cursor;
      const passEnd = pass.start + pass.beats;
      const countIn = from < 0;
      const to = Math.min(end, countIn ? 0 : passEnd);
      if (!countIn) {
        for (const [partId, events] of this.#content.lanes) {
          for (const event of events) {
            const beat = pass.start + event.startBeat;
            if (from === this.#joinAt) {
              const left = beat + event.beats - from;
              if (beat < from && event.midi !== null && left >= SHORTEST_REST) batch.events.push({ ...event, partId, time: timeAt(tempo, from), beats: left, seconds: (left * 60) / tempo.bpm });
            }
            if (beat < from || beat >= to) continue;
            const time = timeAt(tempo, beat);
            if (time >= notBefore) batch.events.push({ ...event, partId, time, seconds: (event.beats * 60) / tempo.bpm });
          }
        }
      }
      for (let beat = Math.ceil(from); beat < to; beat++) {
        const time = timeAt(tempo, beat);
        if (time >= notBefore) batch.clicks.push({ time, countIn, accent: (((beat - pass.start) % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR === 0 });
      }
      this.#joinAt = null;
      this.#cursor = to;
      if (to === passEnd) this.#nextPass(passEnd);
    }
    batch.events.sort((a, b) => a.time - b.time);
    return batch;
  }

  #nextPass(start: number): void {
    if (this.#next) { this.#content = this.#next; this.#next = null; }
    this.#passes = [...this.#passes, { start, beats: this.#content.beats, index: this.#pass.index + 1 }].slice(-KEEP);
  }

  /** Batida contada desde o começo, sem voltar a zero. */
  absoluteBeatAt(time: number): number {
    return beatAt(this.#tempos.findLast((t) => t.time <= time) ?? this.#tempos[0]!, time);
  }

  /** Instante em que uma batida absoluta soa. */
  timeOf(absoluteBeat: number): number {
    return timeAt(this.#tempos.findLast((t) => t.beat <= absoluteBeat) ?? this.#tempos[0]!, absoluteBeat);
  }

  positionAt(time: number): Position {
    const beat = this.absoluteBeatAt(time);
    const pass = this.#passes.findLast((p) => p.start <= beat) ?? this.#passes[0]!;
    const inside = beat - pass.start;
    // Uma volta tão antiga que já não está guardada: ela tinha o tamanho da primeira que sobrou.
    if (inside < 0 && beat >= 0) return { beat: ((inside % pass.beats) + pass.beats) % pass.beats, loopBeats: pass.beats, pass: pass.index + Math.floor(inside / pass.beats) };
    // Entre dois avanços a volta seguinte ainda pode não existir.
    if (inside < pass.beats) return { beat: inside, loopBeats: pass.beats, pass: pass.index };
    return { beat: inside % pass.beats, loopBeats: pass.beats, pass: pass.index + Math.floor(inside / pass.beats) };
  }
}
