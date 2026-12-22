import type { Command, Pattern, ToolArgs } from "./commands.ts";
import { keyLabel, midiToPitch, pitchToMidi, quantizeBeat } from "./music.ts";
import {
  BEATS_PER_BAR, INSTRUMENT_LABELS, MAX_EVENTS_PER_PART, MAX_PARTS, loopBeats,
  type Hit, type Note, type Part, type Song,
} from "./song.ts";

/** O que a pessoa acabou de cantar ou bater com a boca, já em batidas do loop. */
export interface Capture { notes: Note[]; hits: Hit[] }
export interface ApplyContext { capture?: Capture | undefined; newId: () => string }
export type ApplyResult = { ok: true; song: Song; message: string } | { ok: false; error: string };

/** Comandos que mudam a música. transport, history e ask_user são tratados por quem chama. */
export type SongCommand = Exclude<Command, { tool: "transport" | "history" | "ask_user" }>;
export const isSongCommand = (c: Command): c is SongCommand => c.tool !== "transport" && c.tool !== "history" && c.tool !== "ask_user";

const MIN_BEATS = 0.05;
const fail = (error: string): ApplyResult => ({ ok: false, error });
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number) => Math.round(v * 1e4) / 1e4;
const byStart = <T extends { startBeat: number }>(a: T, b: T) => a.startBeat - b.startBeat;

/** Descarta o que começa fora do loop e corta o que passa do fim. */
export function fitNotes(notes: readonly Note[], total: number): Note[] {
  return notes
    .filter((n) => n.startBeat < total)
    .map((n) => ({ ...n, startBeat: round(n.startBeat), beats: round(Math.max(MIN_BEATS, Math.min(n.beats, total - n.startBeat))) }))
    .sort(byStart)
    .slice(0, MAX_EVENTS_PER_PART);
}
export function fitHits(hits: readonly Hit[], total: number): Hit[] {
  return hits.filter((h) => h.startBeat < total).map((h) => ({ ...h, startBeat: round(h.startBeat) })).sort(byStart).slice(0, MAX_EVENTS_PER_PART);
}

/** Repete os eventos até preencher o loop novo. As partes acompanham o loop quando ele cresce. */
function repeatEvents<T extends { startBeat: number }>(events: readonly T[], from: number, to: number): T[] {
  return Array.from({ length: Math.ceil(to / from) }, (_, i) => events.map((e) => ({ ...e, startBeat: e.startBeat + i * from }))).flat();
}

/** Quantos compassos a frase ocupa (1, 2, 4 ou 8), do primeiro ao último compasso com som. */
export function phraseBars(events: readonly { startBeat: number }[]): number {
  if (events.length === 0) return 0;
  const bars = events.map((e) => Math.floor(e.startBeat / BEATS_PER_BAR));
  const span = Math.max(...bars) - Math.min(...bars) + 1;
  return [1, 2, 4].find((n) => span <= n) ?? 8;
}

/**
 * Repete uma frase de `bars` compassos até preencher o loop, a partir do primeiro compasso com som.
 * Cada repetição cai na mesma posição do compasso em que foi cantada.
 */
export function repeatPhrase<T extends { startBeat: number; beats?: number }>(events: readonly T[], bars: number, total: number): T[] {
  const length = bars * BEATS_PER_BAR;
  if (events.length === 0 || length >= total) return [...events];
  const from = Math.floor(Math.min(...events.map((e) => e.startBeat)) / BEATS_PER_BAR) * BEATS_PER_BAR;
  const phrase = events
    .filter((e) => e.startBeat < from + length)
    .map((e) => (e.beats === undefined ? e : { ...e, beats: Math.min(e.beats, length) }));
  const out: T[] = [];
  for (let shift = -Math.ceil(from / length) * length; from + shift < total; shift += length) {
    for (const e of phrase) {
      const startBeat = e.startBeat + shift;
      if (startBeat >= 0 && startBeat < total) out.push({ ...e, startBeat });
    }
  }
  return out;
}

/**
 * Arpejo: em cada compasso, percorre as notas daquele compasso em passos iguais.
 * Um compasso sem notas repete o conjunto do anterior, para a base não sumir.
 */
export function applyPattern(notes: readonly Note[], pattern: Pattern, step: number, total: number): Note[] {
  if (pattern === "as_is" || notes.length === 0) return [...notes];
  const out: Note[] = [];
  let pool: number[] = [];
  const velocity = notes.reduce((sum, n) => sum + n.velocity, 0) / notes.length;
  const firstBar = Math.floor(Math.min(...notes.map((n) => n.startBeat)) / BEATS_PER_BAR);
  for (let bar = firstBar; bar * BEATS_PER_BAR < total; bar++) {
    const from = bar * BEATS_PER_BAR;
    const found = notes.filter((n) => n.startBeat >= from && n.startBeat < from + BEATS_PER_BAR);
    if (found.length > 0) pool = [...new Set(found.map((n) => pitchToMidi(n.pitch)!))].sort((a, b) => a - b);
    if (pattern === "block_chords") {
      for (const midi of pool) out.push({ pitch: midiToPitch(midi), startBeat: from, beats: BEATS_PER_BAR, velocity });
      continue;
    }
    const order = pattern === "arpeggio_up" ? pool
      : pattern === "arpeggio_down" ? [...pool].reverse()
      : [...pool, ...pool.slice(1, -1).reverse()];
    const steps = Math.floor(BEATS_PER_BAR / step + 1e-9);
    for (let i = 0; i < steps; i++) {
      out.push({ pitch: midiToPitch(order[i % order.length]!), startBeat: from + i * step, beats: step, velocity });
    }
  }
  return out;
}

function resolveEvents(
  args: ToolArgs<"replace_part_events"> | ToolArgs<"add_part">, drums: boolean, ctx: ApplyContext, total: number,
): { notes: Note[]; hits: Hit[]; source: Part["source"] } | string {
  const captured = args.events_from === "captured";
  if (captured && !ctx.capture) return "não há nada cantado nesta fala para usar";
  const hits = drums ? fitHits((captured ? ctx.capture!.hits : args.hits) ?? [], total) : [];
  const notes = drums ? [] : fitNotes((captured ? ctx.capture!.notes : args.notes) ?? [], total);
  if (hits.length + notes.length === 0) {
    if (!captured) return drums ? "a parte de bateria veio sem batidas" : "a parte veio sem notas";
    return drums ? "não identifiquei batidas no que você fez" : "não identifiquei notas no que você cantou";
  }
  const bars = args.repeat_bars ?? total / BEATS_PER_BAR;
  const shaped = applyPattern(repeatPhrase(notes, bars, total), args.pattern, args.step_beats, total);
  return {
    notes: fitNotes(shaped, total),
    hits: fitHits(repeatPhrase(hits, bars, total), total),
    source: captured ? (drums ? "boca" : "canto") : "escrita",
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const describeEvents = (p: Pick<Part, "notes" | "hits">) =>
  p.hits.length > 0 ? plural(p.hits.length, "batida", "batidas") : plural(p.notes.length, "nota", "notas");

/** Aplica um comando e devolve uma música nova. A original nunca é alterada. */
export function applyCommand(song: Song, command: SongCommand, ctx: ApplyContext): ApplyResult {
  const total = loopBeats(song);
  const done = (next: Song, message: string): ApplyResult => ({ ok: true, song: next, message });

  if (command.tool === "add_part") {
    const a = command.args;
    if (song.parts.length >= MAX_PARTS) return fail(`o limite é de ${MAX_PARTS} partes`);
    const drums = a.instrument === "drum_kit";
    const events = resolveEvents(a, drums, ctx, total);
    if (typeof events === "string") return fail(events);
    const part: Part = {
      id: ctx.newId(), name: a.name, instrument: a.instrument, source: events.source,
      volumeDb: -6, muted: false, solo: false, darkness: 0, reverb: 0.15, echo: 0, notes: events.notes, hits: events.hits,
    };
    return done({ ...song, parts: [...song.parts, part] }, `Adicionei ${a.name} (${INSTRUMENT_LABELS[a.instrument]}) com ${describeEvents(part)}.`);
  }

  if (command.tool === "set_song") {
    const { bpm, key, loop_bars } = command.args;
    if (bpm === undefined && !key && !loop_bars) return fail("nenhuma mudança informada");
    const next: Song = { ...song, bpm: bpm ?? song.bpm, key: key ?? song.key, loopBars: loop_bars ?? song.loopBars };
    const newTotal = loopBeats(next);
    if (newTotal !== total) {
      next.parts = song.parts.map((p) => ({
        ...p,
        notes: fitNotes(repeatEvents(fitNotes(p.notes, total), total, newTotal), newTotal),
        hits: fitHits(repeatEvents(fitHits(p.hits, total), total, newTotal), newTotal),
      }));
      const crowded = song.parts.find((p) => Math.max(p.notes.length, p.hits.length) * Math.max(1, newTotal / total) > MAX_EVENTS_PER_PART);
      if (crowded) return fail(`${crowded.name} tem notas demais para repetir em ${loop_bars} compassos`);
    }
    const changes: string[] = [];
    if (bpm !== undefined) changes.push(`andamento em ${bpm} BPM`);
    if (key) changes.push(`tom de ${keyLabel(key)}`);
    if (loop_bars) changes.push(`loop de ${plural(loop_bars, "compasso", "compassos")}`);
    return done(next, `Mudei: ${changes.join(", ")}.`);
  }

  const id = command.args.part_id;
  const part = song.parts.find((p) => p.id === id);
  if (!part) return fail(`não achei a parte "${id}"`);
  const update = (patch: Partial<Part>, message: string) =>
    done({ ...song, parts: song.parts.map((p) => (p.id === id ? { ...p, ...patch } : p)) }, message);

  switch (command.tool) {
    case "remove_part":
      return done({ ...song, parts: song.parts.filter((p) => p.id !== id) }, `Removi ${part.name}.`);

    case "replace_part_events": {
      const events = resolveEvents(command.args, part.instrument === "drum_kit", ctx, total);
      if (typeof events === "string") return fail(events);
      return update(events, `Refiz ${part.name} com ${describeEvents(events)}.`);
    }

    case "set_instrument": {
      const next = command.args.instrument;
      if ((next === "drum_kit") !== (part.instrument === "drum_kit")) return fail("não dá para trocar entre bateria e instrumento com notas");
      return update({ instrument: next }, `${part.name} agora toca com ${INSTRUMENT_LABELS[next]}.`);
    }

    case "mix_part": {
      const a = command.args;
      const patch: Partial<Part> = {};
      const changes: string[] = [];
      if (a.volume_db !== undefined || a.volume_change_db !== undefined) {
        patch.volumeDb = clamp((a.volume_db ?? part.volumeDb) + (a.volume_change_db ?? 0), -40, 6);
        changes.push(`volume em ${Math.round(patch.volumeDb)} dB`);
      }
      if (a.muted !== undefined) { patch.muted = a.muted; changes.push(a.muted ? "silenciada" : "de volta"); }
      if (a.solo !== undefined) { patch.solo = a.solo; changes.push(a.solo ? "em solo" : "sem solo"); }
      if (a.darkness !== undefined) { patch.darkness = a.darkness; changes.push(a.darkness > part.darkness ? "mais escura" : "mais brilhante"); }
      if (a.reverb !== undefined) { patch.reverb = a.reverb; changes.push(`reverb em ${Math.round(a.reverb * 100)}%`); }
      if (a.echo !== undefined) { patch.echo = a.echo; changes.push(`eco em ${Math.round(a.echo * 100)}%`); }
      if (changes.length === 0) return fail("nenhuma mudança informada");
      return update(patch, `${part.name}: ${changes.join(", ")}.`);
    }

    case "edit_notes": {
      const a = command.args;
      if (a.operation === "quantize" && part.hits.length > 0) {
        const grid = a.step_beats ?? 0.25;
        return update({ hits: fitHits(part.hits.map((h) => ({ ...h, startBeat: quantizeBeat(h.startBeat, grid, a.strength ?? 1) % total })), total) }, `Ajustei ${part.name} ao tempo.`);
      }
      if (a.operation === "repeat") {
        if (!a.repeat_bars) return fail("faltou dizer quantos compassos repetir");
        if (a.repeat_bars * BEATS_PER_BAR >= total) return fail("a frase já ocupa o loop inteiro");
        const notes = fitNotes(repeatPhrase(part.notes, a.repeat_bars, total), total);
        const hits = fitHits(repeatPhrase(part.hits, a.repeat_bars, total), total);
        return update({ notes, hits }, `Repeti ${part.name} no loop inteiro.`);
      }
      if (part.notes.length === 0) return fail(`${part.name} não tem notas para editar`);
      const index = a.note_index === undefined ? null : a.note_index === -1 ? part.notes.length - 1 : a.note_index;
      const shift = (n: Note, by: number): Note | null => {
        const midi = pitchToMidi(n.pitch)! + by;
        if (midi < 0 || midi > 127) return null;
        const { sungHz: _sung, ...rest } = n;
        return { ...rest, pitch: midiToPitch(midi) };
      };
      switch (a.operation) {
        case "transpose": {
          if (!a.semitones) return fail("faltou dizer quantos semitons");
          const moved = part.notes.map((n) => shift(n, a.semitones!));
          if (moved.includes(null)) return fail("essa mudança passa do limite de notas");
          return update({ notes: moved as Note[] }, `Transpus ${part.name} em ${a.semitones > 0 ? "+" : ""}${a.semitones} semitons.`);
        }
        case "shift_note": {
          const target = index === null ? undefined : part.notes[index];
          if (!target || !a.semitones) return fail("não achei a nota para mudar");
          const moved = shift(target, a.semitones);
          if (!moved) return fail("essa mudança passa do limite de notas");
          return update({ notes: part.notes.map((n, i) => (i === index ? moved : n)) }, `A nota ${index! + 1} de ${part.name} foi de ${target.pitch} para ${moved.pitch}.`);
        }
        case "delete_note": {
          if (index === null || !part.notes[index]) return fail("não achei a nota para apagar");
          if (part.notes.length === 1) return fail("é a única nota da parte; remova a parte inteira");
          return update({ notes: part.notes.filter((_, i) => i !== index) }, `Apaguei a nota ${index + 1} de ${part.name}.`);
        }
        case "quantize": {
          const grid = a.step_beats ?? 0.25;
          const notes = part.notes.map((n) => ({ ...n, startBeat: quantizeBeat(n.startBeat, grid, a.strength ?? 1) % total }));
          return update({ notes: fitNotes(notes, total) }, `Ajustei ${part.name} ao tempo.`);
        }
        case "stretch": {
          if (!a.factor) return fail("faltou dizer quanto esticar");
          return update({ notes: fitNotes(part.notes.map((n) => ({ ...n, beats: n.beats * a.factor! })), total) }, `Mudei a duração das notas de ${part.name}.`);
        }
        case "arpeggiate": {
          const pattern = a.pattern && a.pattern !== "as_is" ? a.pattern : "arpeggio_up";
          return update({ notes: fitNotes(applyPattern(part.notes, pattern, a.step_beats ?? 0.5, total), total) }, `Transformei ${part.name} em ${pattern === "block_chords" ? "acordes" : "arpejo"}.`);
        }
      }
    }
  }
}
