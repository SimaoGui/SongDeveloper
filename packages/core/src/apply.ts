import type { Command, Pattern, ToolArgs } from "./commands.ts";
import { guessKey, keyLabel, midiToPitch, noteLabel, pitchToMidi, quantizeBeat, type Key } from "./music.ts";
import {
  BEATS_PER_BAR, INSTRUMENT_LABELS, MAX_EVENTS_PER_PART, MAX_PARTS, emptySong, loopBeats,
  type Hit, type Note, type Part, type Song, type VoiceLine,
} from "./song.ts";
import { editSection, forgetPart, placeNew, placePart, setSections } from "./sections.ts";
import { TIMBRES, timbreOf } from "./timbres.ts";

/** O que a pessoa acabou de cantar ou bater com a boca, já em batidas do loop. */
export interface Capture { notes: Note[]; hits: Hit[]; voice?: VoiceLine | undefined; key?: Key | undefined }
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

/** Um som cantado um pouco antes do compasso pertence a ele. Também vale para o fim do loop. */
const EARLY_BEATS = 0.12;
const barOf = (beat: number): number => Math.floor((beat + EARLY_BEATS) / BEATS_PER_BAR);

/** Dois sons iguais no mesmo instante soariam dobrados: fica o mais forte. */
function dedupe<T extends { startBeat: number; velocity: number }>(events: readonly T[], idOf: (e: T) => string): T[] {
  const kept = new Map<string, T>();
  for (const e of events) {
    const id = `${idOf(e)}@${e.startBeat}`;
    const other = kept.get(id);
    if (!other || e.velocity > other.velocity) kept.set(id, e);
  }
  return [...kept.values()];
}

/** Descarta o que começa fora do loop e corta o que passa do fim. */
export function fitNotes(notes: readonly Note[], total: number): Note[] {
  const fitted = notes
    .map((n) => ({ ...n, startBeat: round(n.startBeat) }))
    .filter((n) => n.startBeat < total)
    .map((n) => ({ ...n, beats: round(Math.max(MIN_BEATS, Math.min(n.beats, total - n.startBeat))) }));
  return dedupe(fitted, (n) => String(pitchToMidi(n.pitch))).sort(byStart).slice(0, MAX_EVENTS_PER_PART);
}
export function fitHits(hits: readonly Hit[], total: number): Hit[] {
  const fitted = hits.map((h) => ({ ...h, startBeat: round(h.startBeat) })).filter((h) => h.startBeat < total);
  return dedupe(fitted, (h) => h.drum).sort(byStart).slice(0, MAX_EVENTS_PER_PART);
}

/** A voz mostra o que foi cantado uma vez só, e o que passa do fim do loop não aparece. */
function fitVoice(voice: VoiceLine | undefined, total: number): VoiceLine | undefined {
  const fitted = voice?.map((piece) => piece.filter(([beat]) => beat <= total)).filter((piece) => piece.length > 1);
  return fitted?.length ? fitted : undefined;
}

/** Repete os eventos até preencher o loop novo. As partes acompanham o loop quando ele cresce. */
function repeatEvents<T extends { startBeat: number }>(events: readonly T[], from: number, to: number): T[] {
  return Array.from({ length: Math.ceil(to / from) }, (_, i) => events.map((e) => ({ ...e, startBeat: e.startBeat + i * from }))).flat();
}

/** Onde a frase começa e quanto dura até o último ataque. O loop é um círculo: a frase pode passar do fim para o começo. */
function phraseSpan(events: readonly { startBeat: number }[], total: number): { start: number; span: number } {
  const starts = [...new Set(events.map((e) => e.startBeat))].sort((a, b) => a - b);
  // A frase é o que sobra fora do maior silêncio. No empate, vale o silêncio do fim do loop.
  let start = starts[0]!, silence = total - starts.at(-1)! + starts[0]!;
  for (let i = 1; i < starts.length; i++) {
    const gap = starts[i]! - starts[i - 1]!;
    if (gap > silence + EARLY_BEATS) { silence = gap; start = starts[i]!; }
  }
  return { start, span: total - silence };
}

/** Tamanho da frase em compassos (1, 2, 4 ou 8), contado do primeiro ao último ataque, comece onde começar. */
export function phraseBars(events: readonly { startBeat: number }[], total: number): number {
  if (events.length === 0) return 0;
  const { span } = phraseSpan(events, total);
  return [1, 2, 4].find((n) => span < n * BEATS_PER_BAR - EARLY_BEATS) ?? 8;
}

/**
 * Repete uma frase de `bars` compassos até preencher o loop, mantendo a posição em que ela foi cantada.
 * Se a frase for maior que isso, valem só os primeiros `bars` compassos com som.
 */
export function repeatPhrase<T extends { startBeat: number; beats?: number }>(events: readonly T[], bars: number, total: number): T[] {
  const length = bars * BEATS_PER_BAR;
  if (events.length === 0 || length >= total) return [...events];
  const { start, span } = phraseSpan(events, total);
  const from = span < length - EARLY_BEATS ? start : barOf(start) * BEATS_PER_BAR - EARLY_BEATS;
  const out: T[] = [];
  for (const e of events) {
    const offset = (e.startBeat - from + total) % total;
    if (offset >= length - (from === start ? EARLY_BEATS : 0)) continue;
    const beats = e.beats === undefined ? {} : { beats: Math.min(e.beats, length) };
    for (let shift = 0; shift < total; shift += length) {
      const at = (e.startBeat + shift) % total;
      // Um ataque adiantado no fim do loop é o tempo 0 da próxima volta.
      out.push({ ...e, ...beats, startBeat: total - at < EARLY_BEATS ? 0 : at });
    }
  }
  return out.sort(byStart);
}

/**
 * Arpejo: em cada compasso, percorre as notas daquele compasso em passos iguais.
 * Um compasso sem notas repete o conjunto do anterior, para a base não sumir.
 */
export function applyPattern(notes: readonly Note[], pattern: Pattern, step: number, total: number): Note[] {
  if (pattern === "as_is" || notes.length === 0) return [...notes];
  const out: Note[] = [];
  let pool: number[] = [];
  const velocity = clamp(round(notes.reduce((sum, n) => sum + n.velocity, 0) / notes.length), 0.05, 1);
  const firstBar = barOf(Math.min(...notes.map((n) => n.startBeat)));
  for (let bar = firstBar; bar * BEATS_PER_BAR < total; bar++) {
    const from = bar * BEATS_PER_BAR;
    const found = notes.filter((n) => barOf(n.startBeat) === bar);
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
): Pick<Part, "notes" | "hits" | "source" | "repeatBars" | "voice"> | string {
  const captured = args.events_from === "captured";
  if (captured && !ctx.capture) return "não há nada cantado nesta fala para usar";
  const hits = drums ? fitHits((captured ? ctx.capture!.hits : args.hits) ?? [], total) : [];
  const notes = drums ? [] : fitNotes((captured ? ctx.capture!.notes : args.notes) ?? [], total);
  if (hits.length + notes.length === 0) {
    if (!captured) return drums ? "a parte de bateria veio sem batidas" : "a parte veio sem notas";
    return drums ? "não identifiquei batidas no que você fez" : "não identifiquei notas no que você cantou";
  }
  const repeats = args.repeat_bars !== undefined && args.repeat_bars * BEATS_PER_BAR < total;
  const bars = repeats ? args.repeat_bars! : total / BEATS_PER_BAR;
  const shaped = applyPattern(repeatPhrase(notes, bars, total), args.pattern, args.step_beats, total);
  return {
    notes: fitNotes(shaped, total),
    hits: fitHits(repeatPhrase(hits, bars, total), total),
    source: captured ? (drums ? "boca" : "canto") : "escrita",
    repeatBars: repeats ? args.repeat_bars : undefined,
    voice: captured && !drums ? fitVoice(ctx.capture!.voice, total) : undefined,
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const decimal = (n: number) => String(Math.round(n * 10) / 10).replace(".", ",");
const INTERVALS: Record<number, string> = { 2: "um tom", 12: "uma oitava", 24: "duas oitavas" };
const describeInterval = (semitones: number) =>
  `${semitones > 0 ? "subiu" : "desceu"} ${INTERVALS[Math.abs(semitones)] ?? plural(Math.abs(semitones), "semitom", "semitons")}`;

/** O que já foi cantado na música. Um baixo de duas notas não diz o tom sozinho, mas ajuda o canto seguinte a dizer. */
export const sungNotes = (song: Song, exceptId: string | null = null): Note[] =>
  song.parts.filter((p) => p.id !== exceptId && p.source === "canto").flatMap((p) => p.notes);
/** O tom gravado em uma música nova é só um valor inicial. Ele passa a valer quando alguém o escolhe, ou quando há notas escritas nele. */
export const hasKey = (song: Song, exceptId: string | null = null): boolean =>
  song.keySet === true || song.parts.some((p) => p.id !== exceptId && p.source !== "canto" && p.notes.length > 0);

/** Enquanto a música não tem tom, o canto o define, para o resto acompanhar a pessoa. */
function followSinging(song: Song, replacedId: string | null, notes: readonly Note[], source: Part["source"], heard: Key | undefined): { song: Song; message: string } {
  const unchanged = { song, message: "" };
  if (source !== "canto" || hasKey(song, replacedId)) return unchanged;
  const key = heard ?? guessKey([...sungNotes(song, replacedId), ...notes]);
  return key ? { song: { ...song, key, keySet: true, keySung: true }, message: ` Pelo seu canto, a música está em ${keyLabel(key)}.` } : unchanged;
}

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
      id: ctx.newId(), name: a.name, instrument: a.instrument, ...(a.timbre && { timbre: a.timbre }),
      volumeDb: -6, muted: false, solo: false, darkness: 0, reverb: 0.15, echo: 0, ...events,
    };
    const label = a.timbre ? TIMBRES[a.timbre].name : INSTRUMENT_LABELS[a.instrument];
    const kind = plain(a.name).includes(plain(label)) ? "" : ` (${label})`;
    const tuned = followSinging(song, null, a.pattern === "as_is" ? part.notes : fitNotes(ctx.capture?.notes ?? [], total), part.source, ctx.capture?.key);
    const placed = placeNew({ ...tuned.song, parts: [...song.parts, part] }, part.id, a.sections);
    if (typeof placed === "string") return fail(placed);
    return done(placed.song, `Adicionei ${a.name}${kind} com ${describeEvents(part)}.${placed.message}${tuned.message}`);
  }
  if (command.tool === "set_sections") return setSections(song, command.args);
  if (command.tool === "edit_section") return editSection(song, command.args);

  if (command.tool === "set_song") {
    const { bpm, key, loop_bars } = command.args;
    if (bpm === undefined && !key && !loop_bars) return fail("nenhuma mudança informada");
    const next: Song = { ...song, bpm: bpm ?? song.bpm, key: key ?? song.key, ...(key && { keySet: true, keySung: undefined }), loopBars: loop_bars ?? song.loopBars };
    const newTotal = loopBeats(next);
    if (newTotal !== total) {
      next.parts = song.parts.map((p) => ({
        ...p,
        notes: fitNotes(repeatEvents(fitNotes(p.notes, total), total, newTotal), newTotal),
        hits: fitHits(repeatEvents(fitHits(p.hits, total), total, newTotal), newTotal),
        repeatBars: p.repeatBars && p.repeatBars * BEATS_PER_BAR < newTotal ? p.repeatBars : undefined,
        voice: fitVoice(p.voice, newTotal),
      }));
      const crowded = song.parts.find((p) => Math.max(p.notes.length, p.hits.length) * Math.max(1, newTotal / total) > MAX_EVENTS_PER_PART);
      if (crowded) return fail(`${crowded.name} tem notas demais para repetir em ${loop_bars} compassos`);
    }
    const changes: string[] = [];
    if (bpm !== undefined) changes.push(`andamento em ${decimal(bpm)} BPM`);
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
    case "remove_part": {
      const next = { ...forgetPart(song, id), parts: song.parts.filter((p) => p.id !== id) };
      // Sem nenhuma nota, o tom que o canto definiu não vale mais: o próximo canto escolhe de novo.
      if (song.keySung && next.parts.every((p) => p.notes.length === 0)) Object.assign(next, { key: emptySong().key, keySet: undefined, keySung: undefined });
      // Sem nenhuma parte, a tela volta ao começo, e o que vier depois é outra música.
      if (next.parts.length === 0) delete next.sections;
      return done(next, `Removi ${part.name}.`);
    }

    case "replace_part_events": {
      const events = resolveEvents(command.args, part.instrument === "drum_kit", ctx, total);
      if (typeof events === "string") return fail(events);
      const tuned = followSinging(song, id, command.args.pattern === "as_is" ? events.notes : fitNotes(ctx.capture?.notes ?? [], total), events.source, ctx.capture?.key);
      const parts = song.parts.map((p) => (p.id === id ? { ...p, ...events } : p));
      return done({ ...tuned.song, parts }, `Refiz ${part.name} com ${describeEvents(events)}.${tuned.message}`);
    }

    case "set_instrument": {
      const { instrument: next, timbre } = command.args;
      if (!next) return fail("nenhuma mudança informada");
      if ((next === "drum_kit") !== (part.instrument === "drum_kit")) return fail("não dá para trocar entre bateria e instrumento com notas");
      return update({ instrument: next, timbre }, `${capital(part.name)} agora toca com ${TIMBRES[timbreOf({ instrument: next, timbre })].name}.`);
    }

    case "place_part": return placePart(song, part, command.args);

    case "mix_part": {
      const a = command.args;
      const patch: Partial<Part> = {};
      const changes: string[] = [];
      if (a.volume_db !== undefined || a.volume_change_db !== undefined) {
        patch.volumeDb = clamp((a.volume_db ?? part.volumeDb) + (a.volume_change_db ?? 0), -40, 6);
        changes.push(`volume em ${Math.round(patch.volumeDb)} dB`);
      }
      if (a.muted !== undefined) { patch.muted = a.muted; changes.push(a.muted ? "sem som" : "com som de novo"); }
      if (a.solo !== undefined) { patch.solo = a.solo; changes.push(a.solo ? "tocando em destaque, só com quem também estiver em solo" : "fora do solo"); }
      if (a.darkness !== undefined) { patch.darkness = a.darkness; changes.push(a.darkness > part.darkness ? "som mais escuro" : "som mais brilhante"); }
      if (a.reverb !== undefined) { patch.reverb = a.reverb; changes.push(`reverb em ${Math.round(a.reverb * 100)}%`); }
      if (a.echo !== undefined) { patch.echo = a.echo; changes.push(`eco em ${Math.round(a.echo * 100)}%`); }
      if (changes.length === 0) return fail("nenhuma mudança informada");
      return update(patch, `${capital(part.name)}: ${changes.join(", ")}.`);
    }

    case "edit_notes": {
      const a = command.args;
      if (a.operation === "quantize" && part.hits.length > 0) {
        const grid = a.step_beats ?? 0.25;
        return update({ hits: fitHits(part.hits.map((h) => ({ ...h, startBeat: quantizeBeat(h.startBeat, grid, a.strength ?? 1) % total })), total) }, `Ajustei ${part.name} ao tempo certo.`);
      }
      if (a.operation === "repeat") {
        if (!a.repeat_bars) return fail("faltou dizer quantos compassos repetir");
        if (a.repeat_bars * BEATS_PER_BAR >= total) return fail("a frase já ocupa o loop inteiro");
        const notes = fitNotes(repeatPhrase(part.notes, a.repeat_bars, total), total);
        const hits = fitHits(repeatPhrase(part.hits, a.repeat_bars, total), total);
        return update({ notes, hits, repeatBars: a.repeat_bars }, `Repeti ${part.name} no loop inteiro.`);
      }
      if (part.notes.length === 0) return fail(`${part.name} não tem notas para editar`);
      const index = a.note_index === undefined ? null : a.note_index === -1 ? part.notes.length - 1 : a.note_index;
      const shift = (n: Note, by: number): Note | null => {
        const midi = pitchToMidi(n.pitch)! + by;
        if (midi < 0 || midi > 127) return null;
        const { sungHz: _sung, ...rest } = n;
        return { ...rest, pitch: midiToPitch(midi) };
      };
      /** A mesma nota nas outras repetições da frase. */
      const isTwin = (n: Note, target: Note): boolean => {
        if (n === target) return true;
        if (a.only_here || !part.repeatBars || n.pitch !== target.pitch) return false;
        const length = part.repeatBars * BEATS_PER_BAR;
        const apart = Math.abs(n.startBeat - target.startBeat) % length;
        return Math.min(apart, length - apart) < EARLY_BEATS;
      };
      switch (a.operation) {
        case "transpose": {
          if (!a.semitones) return fail("faltou dizer quantos semitons");
          const moved = part.notes.map((n) => shift(n, a.semitones!));
          if (moved.includes(null)) return fail("essa mudança passa do limite de notas");
          // Uma oitava acima, a linha da voz ficaria longe das notas e não diria mais nada.
          return update({ notes: moved as Note[], voice: undefined }, `${capital(part.name)} ${describeInterval(a.semitones)}.`);
        }
        case "shift_note": {
          const target = index === null ? undefined : part.notes[index];
          if (!target || !a.semitones) return fail("não achei a nota para mudar");
          const moved = shift(target, a.semitones);
          if (!moved) return fail("essa mudança passa do limite de notas");
          const notes = part.notes.map((n) => (isTwin(n, target) ? shift(n, a.semitones!)! : n));
          return update({ notes }, `Em ${part.name}, ${noteLabel(target.pitch)} virou ${noteLabel(moved.pitch)}.`);
        }
        case "delete_note": {
          const target = index === null ? undefined : part.notes[index];
          if (!target) return fail("não achei a nota para apagar");
          const notes = part.notes.filter((n) => !isTwin(n, target));
          if (notes.length === 0) return fail("é a única nota da parte; remova a parte inteira");
          return update({ notes }, `Apaguei a nota ${noteLabel(target.pitch)} de ${part.name}.`);
        }
        case "quantize": {
          const grid = a.step_beats ?? 0.25;
          const notes = part.notes.map((n) => ({ ...n, startBeat: quantizeBeat(n.startBeat, grid, a.strength ?? 1) % total }));
          return update({ notes: fitNotes(notes, total) }, `Ajustei ${part.name} ao tempo certo.`);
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
