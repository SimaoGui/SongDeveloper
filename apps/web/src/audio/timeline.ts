import { BEATS_PER_BAR, loopBeats, pitchToMidi, songTurns, type DrumId, type Part, type Song, type Turn } from "@songdev/core";

/**
 * Matemática do loop e das seções, sem Web Audio.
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
export interface LoopContent {
  beats: number;
  lanes: ReadonlyMap<string, readonly PartEvent[]>;
  /** As voltas, na ordem em que tocam. Depois da última, vem a primeira. */
  turns: readonly Turn[];
}

export interface ScheduledEvent extends PartEvent { partId: string; time: number; seconds: number }
export interface Click { time: number; accent: boolean; countIn: boolean }
export interface Batch { events: ScheduledEvent[]; clicks: Click[] }

/** Onde o loop está. beat é negativo durante a contagem de entrada. `turn` diz em que ponto da música esta volta fica. */
export interface Position { beat: number; loopBeats: number; pass: number; turn: Turn }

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

/** Tocar uma seção só. `whole`: em voltas inteiras do loop, mesmo que a seção acabe antes; quem canta precisa delas. */
export interface Only { section: string | null; whole?: boolean }

export function loopContent(song: Song, only?: Only | null): LoopContent {
  const beats = loopBeats(song), all = songTurns(song);
  const own = only ? all.filter((turn) => turn.section === only.section) : [];
  const turns = own.length === 0 ? all : only!.whole ? [{ ...own[0]!, beats }] : own;
  return { beats, turns, lanes: new Map(song.parts.map((p) => [p.id, partEvents(p).filter((e) => e.startBeat < beats)])) };
}

/** A mesma volta depois de uma mudança nas seções. Se a seção encolheu, é a última dela; se saiu, o começo da que tomou o lugar. */
export function sameTurn(turns: readonly Turn[], { section, nth, start }: Pick<Turn, "section" | "nth" | "start">): { index: number; exact: boolean } {
  const exact = turns.findIndex((turn) => turn.section === section && turn.nth === nth);
  if (exact >= 0) return { index: exact, exact: true };
  const last = turns.findLastIndex((turn) => turn.section === section);
  if (last >= 0) return { index: last, exact: false };
  const there = Math.max(0, turns.findLastIndex((turn) => turn.start <= start));
  return { index: Math.max(0, there - turns[there]!.nth), exact: false };
}
function turnAfter(turns: readonly Turn[], turn: Turn): Turn {
  const { index } = sameTurn(turns, turn);
  // De uma seção que não existe mais, ou que não está tocando, vai para a que ficou no lugar dela.
  return turns[index]!.section === turn.section ? turns[(index + 1) % turns.length]! : turns[index]!;
}

interface Pass { start: number; beats: number; index: number; turn: Turn }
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

  /** `turn`: em que volta começar. */
  constructor(start: Tempo, content: LoopContent, turn: Turn = content.turns[0]!) {
    this.#tempos = [start];
    this.#content = content;
    this.#cursor = start.beat;
    this.#joinAt = start.beat > 0 ? start.beat : null;
    this.#passes = [{ start: 0, beats: turn.beats, index: 0, turn }];
  }

  get #tempo(): Tempo { return this.#tempos.at(-1)!; }
  get #pass(): Pass { return this.#passes.at(-1)!; }
  get hasPending(): boolean { return this.#next !== null; }

  /** As notas novas entram no começo da próxima volta. Quem toca nesta seção muda já. */
  queue(content: LoopContent): void {
    this.#next = content;
    const pass = this.#pass, same = sameTurn(content.turns, pass.turn), next = content.turns[same.index]!;
    const turn = next.section === pass.turn.section ? { ...pass.turn, silent: next.silent } : pass.turn;
    // Um loop encurtado não espera a volta antiga inteira: a virada é no próximo múltiplo do tamanho novo.
    const length = same.exact ? next.beats : content.beats;
    const beats = length >= pass.beats ? pass.beats : Math.min(pass.beats, Math.max(1, Math.ceil((this.#cursor - pass.start) / length)) * length);
    this.#passes = [...this.#passes.slice(0, -1), { ...pass, beats, turn }];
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
          if (pass.turn.silent.includes(partId)) continue;
          for (const loopEvent of events) {
            const beat = pass.start + loopEvent.startBeat;
            if (beat >= passEnd) continue;
            // Uma seção pode acabar no meio do loop, e a nota acaba com ela.
            const event = loopEvent.midi === null ? loopEvent : { ...loopEvent, beats: Math.min(loopEvent.beats, passEnd - beat) };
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
    this.#passes = [...this.#passes, this.#after(this.#pass, start)].slice(-KEEP);
  }
  #after({ turn: last, index }: Pass, start: number): Pass {
    const turn = turnAfter(this.#content.turns, last);
    return { start, beats: turn.beats, index: index + 1, turn };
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
    let pass = this.#passes.findLast((p) => p.start <= beat) ?? this.#passes[0]!;
    const inside = beat - pass.start;
    // Uma volta tão antiga que já não está guardada: ela tinha o tamanho da primeira que sobrou.
    if (inside < 0 && beat >= 0) return { beat: ((inside % pass.beats) + pass.beats) % pass.beats, loopBeats: pass.beats, pass: pass.index + Math.floor(inside / pass.beats), turn: pass.turn };
    // Entre dois avanços a volta seguinte ainda pode não existir.
    while (beat - pass.start >= pass.beats) pass = this.#after(pass, pass.start + pass.beats);
    return { beat: beat - pass.start, loopBeats: pass.beats, pass: pass.index, turn: pass.turn };
  }
}
