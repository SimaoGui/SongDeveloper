import { isDeepStrictEqual } from "node:util";
import {
  applyCommand, beatsToSeconds, isSongCommand, loopBeats, parseCommand, phraseBars, pitchToMidi,
  type Capture, type Command, type DrumId, type Song,
} from "@songdev/core";
import type { DetectedHit, DetectedNote } from "@songdev/listen";
import type { ToolCall } from "@songdev/server";
import { callsOf, type ExpectedCall, type Sample } from "./manifest.ts";

/** Contas da Fase 0. Funções puras: recebem o que foi pedido e o que foi ouvido, sem ler arquivos. */

export type MelodySample = Extract<Sample, { kind: "melodia" }>;
export type BeatSample = Extract<Sample, { kind: "batida" }>;
export type RequestSample = Extract<Sample, { kind: "pedido" }>;
export type HeardNote = Pick<DetectedNote, "midi" | "startSec"> & Partial<Pick<DetectedNote, "durationSec">>;
export type HeardHit = Pick<DetectedHit, "drum" | "startSec">;

export const TARGETS = { melodia: 0.9, batida: 0.8, pedido: 0.9 } as const;
export const NOTE_TOLERANCE = { cents: 50, sec: 0.15 } as const;
/** Menos da metade do menor intervalo entre batidas do roteiro (187 ms), para nenhuma batida servir a duas vizinhas. */
export const HIT_TOLERANCE_SEC = 0.09;
/**
 * Até onde a afinação pode deslizar sem contar como erro, em semitons: de uma nota para a outra e na melodia toda.
 * Com menos notas que o mínimo, um erro do detector poderia passar por deslize.
 */
export const DRIFT_LIMIT = { perNote: 0.2, total: 2, minNotes: 5 } as const;

interface Counts {
  expected: number;
  detected: number;
  correct: number;
  /** Ouvida no tempo certo, mas com outra altura (nota) ou outro som (batida). */
  wrong: number;
  missing: number;
  extra: number;
  /** Certas ÷ (pedidas + a mais). É o número comparado com a meta. */
  accuracy: number;
  fMeasure: number;
  /** Quanto a gravação começa depois do tempo 0 do roteiro. Já descontado dos erros de tempo. */
  offsetSec: number | null;
  /** Erro médio de tempo, em módulo, das que casaram. */
  timingMs: number | null;
}
export interface Pair { expected: number; detected: number; correct: boolean; timingMs: number }
export interface NoteScore extends Counts {
  /** Diferença média de altura entre o roteiro e a voz, em semitons. Fracionária: inclui a afinação de quem canta sem referência. */
  transposition: number | null;
  /** Quanto a afinação subiu ou desceu, aos poucos, da primeira à última nota, em semitons. É da voz, e não conta como erro. */
  drift: number | null;
  /** Mediana do erro de duração das notas certas, em módulo. Só informa: a meta não olha a duração. */
  lengthMs: number | null;
  /** Acerto só pela ordem e pela altura, sem olhar o tempo. Bem acima de accuracy = o problema é o ritmo. */
  pitchOnly: number;
  pairs: (Pair & { cents: number })[];
}
export interface HitScore extends Counts {
  /** Som certo ÷ batidas ouvidas no tempo certo. */
  classAccuracy: number | null;
  pairs: Pair[];
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};
const mean = (values: number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;
const ratio = (part: number, whole: number): number => (whole > 0 ? part / whole : 1);

/** Percentil pelo método do posto mais próximo: sempre devolve um valor que aconteceu. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

/**
 * Casa dois eventos por vez, sem trocar a ordem, maximizando a soma de value.
 * value <= 0 significa que o par não pode existir.
 */
function align(rows: number, cols: number, value: (row: number, col: number) => number): [number, number][] {
  const best = Array.from({ length: rows + 1 }, () => new Float64Array(cols + 1));
  for (let r = rows - 1; r >= 0; r--) {
    for (let c = cols - 1; c >= 0; c--) {
      const v = value(r, c);
      best[r]![c] = Math.max(best[r + 1]![c]!, best[r]![c + 1]!, v > 0 ? v + best[r + 1]![c + 1]! : 0);
    }
  }
  const pairs: [number, number][] = [];
  for (let r = 0, c = 0; r < rows && c < cols;) {
    if (best[r]![c] === best[r + 1]![c]) r++;
    else if (best[r]![c] === best[r]![c + 1]) c++;
    else pairs.push([r++, c++]);
  }
  return pairs;
}

function counts(expected: number, detected: number, pairs: Pair[], offsetSec: number | null): Counts {
  const correct = pairs.filter((p) => p.correct).length;
  const missing = expected - pairs.length;
  const extra = detected - pairs.length;
  return {
    expected, detected, correct, wrong: pairs.length - correct, missing, extra,
    accuracy: ratio(correct, expected + extra),
    fMeasure: ratio(2 * correct, expected + detected),
    offsetSec: pairs.length > 0 ? offsetSec : null,
    timingMs: pairs.length > 0 ? mean(pairs.map((p) => Math.abs(p.timingMs))) : null,
  };
}

/** Compara candidatos por uma lista de critérios, do mais importante para o menos. Maior é melhor. */
const better = (a: number[], b: number[] | null): boolean => {
  if (!b) return true;
  const i = a.findIndex((v, k) => Math.abs(v - b[k]!) > 1e-9);
  return i >= 0 && a[i]! > b[i]!;
};

const REFINEMENTS = 3;

export function scoreNotes(sample: MelodySample, heard: HeardNote[], tolerance: { cents: number; sec: number } = NOTE_TOLERANCE): NoteScore {
  const wanted = sample.notes.map((n) => ({ midi: pitchToMidi(n.pitch)!, startSec: beatsToSeconds(n.startBeat, sample.bpm), durationSec: beatsToSeconds(n.beats, sample.bpm) }));
  const notes = [...heard].sort((a, b) => a.startSec - b.startSec);
  const best = fitNotes(wanted, notes, tolerance);
  const right = best.pairs.filter((p) => p.correct);
  const lengthErrors = right.flatMap((p) => {
    const heardFor = notes[p.detected]!.durationSec;
    return heardFor === undefined ? [] : [Math.abs(heardFor - wanted[p.expected]!.durationSec) * 1000];
  });
  const inOrder = fitNotes(wanted, notes, { cents: tolerance.cents, sec: Infinity });
  const correctInOrder = inOrder.pairs.filter((p) => p.correct).length;
  return {
    ...counts(wanted.length, notes.length, best.pairs, best.offsetSec),
    transposition: right.length > 0 ? best.transposition : null,
    drift: right.length > 0 ? best.driftPerNote * (wanted.length - 1) : null,
    lengthMs: lengthErrors.length > 0 ? median(lengthErrors) : null,
    pitchOnly: ratio(correctInOrder, wanted.length + notes.length - inOrder.pairs.length),
    pairs: best.pairs,
  };
}

/**
 * Inclinação mais comum entre todos os pares de notas (Theil-Sen). Poucas notas erradas não a mudam:
 * o deslize sai do conjunto da melodia, e não de uma nota que ele faria virar certa.
 */
function driftOf(errors: { at: number; semitones: number }[], noteCount: number): number {
  if (errors.length < DRIFT_LIMIT.minNotes) return 0;
  const slopes = errors.flatMap((a, i) => errors.slice(i + 1).map((b) => (b.semitones - a.semitones) / (b.at - a.at)));
  const limit = Math.min(DRIFT_LIMIT.perNote, DRIFT_LIMIT.total / (noteCount - 1));
  return Math.min(limit, Math.max(-limit, median(slopes)));
}

/**
 * Procura a transposição, o deslize e o atraso que mais aproveitam a gravação.
 * Cada par (nota pedida, nota ouvida) é um palpite; a mediana dos acertos refina o palpite.
 */
function fitNotes(wanted: HeardNote[], heard: HeardNote[], tolerance: { cents: number; sec: number }) {
  let best = { transposition: 0, driftPerNote: 0, offsetSec: 0, pairs: [] as NoteScore["pairs"] };
  let bestRank: number[] | null = null;
  const middle = (wanted.length - 1) / 2;
  const above = (r: number, c: number) => heard[c]!.midi - wanted[r]!.midi;

  const refine = (row: number, col: number, follows: boolean) => {
    let transposition = above(row, col);
    let driftPerNote = 0;
    let offsetSec = heard[col]!.startSec - wanted[row]!.startSec;
    for (let round = 0; round < REFINEMENTS; round++) {
      const cents = (r: number, c: number) => (above(r, c) - transposition - driftPerNote * (r - middle)) * 100;
      const late = (r: number, c: number) => heard[c]!.startSec - wanted[r]!.startSec - offsetSec;
      const pairs = align(wanted.length, heard.length, (r, c) => {
        const lateness = Math.abs(late(r, c));
        if (lateness > tolerance.sec) return 0;
        const right = Math.abs(cents(r, c)) <= tolerance.cents;
        return (right ? 1 : 1e-3) + 1e-6 * (1 - lateness / tolerance.sec);
      }).map(([r, c]) => ({ expected: r, detected: c, correct: Math.abs(cents(r, c)) <= tolerance.cents, timingMs: late(r, c) * 1000, cents: cents(r, c) }));
      const right = pairs.filter((p) => p.correct);
      const rank = [right.length, pairs.length, right.length > 0 ? -mean(right.map((p) => Math.abs(p.cents) + Math.abs(p.timingMs))) : 0];
      if (better(rank, bestRank)) { bestRank = rank; best = { transposition, driftPerNote, offsetSec, pairs }; }
      if (right.length === 0) break;
      if (follows) driftPerNote = driftOf(pairs.map((p) => ({ at: p.expected, semitones: above(p.expected, p.detected) })), wanted.length);
      transposition = median(right.map((p) => above(p.expected, p.detected) - driftPerNote * (p.expected - middle)));
      offsetSec += median(right.map((p) => p.timingMs)) / 1000;
    }
  };
  wanted.forEach((_, row) => heard.forEach((_, col) => { refine(row, col, false); refine(row, col, true); }));
  return best;
}

export function scoreHits(sample: BeatSample, heard: HeardHit[], toleranceSec: number = HIT_TOLERANCE_SEC): HitScore {
  const wanted = sample.hits.map((h) => ({ drum: h.drum, startSec: beatsToSeconds(h.startBeat, sample.bpm) }));
  const hits = [...heard].sort((a, b) => a.startSec - b.startSec);
  let best = { offsetSec: 0, pairs: [] as Pair[] };
  let bestRank: number[] | null = null;
  for (const w of wanted) {
    for (const h of hits) {
      let offsetSec = h.startSec - w.startSec;
      for (let round = 0; round < REFINEMENTS; round++) {
        const late = (r: number, c: number) => hits[c]!.startSec - wanted[r]!.startSec - offsetSec;
        // O som não entra no casamento: primeiro o tempo, depois se confere se o som está certo.
        const pairs = align(wanted.length, hits.length, (r, c) => {
          const lateness = Math.abs(late(r, c));
          return lateness > toleranceSec ? 0 : 1 + 1e-6 * (1 - lateness / toleranceSec);
        }).map(([r, c]) => ({ expected: r, detected: c, correct: wanted[r]!.drum === hits[c]!.drum, timingMs: late(r, c) * 1000 }));
        const rank = [pairs.length, pairs.filter((p) => p.correct).length, -mean(pairs.map((p) => Math.abs(p.timingMs)))];
        if (better(rank, bestRank)) { bestRank = rank; best = { offsetSec, pairs }; }
        offsetSec += median(pairs.map((p) => p.timingMs)) / 1000;
      }
    }
  }
  const base = counts(wanted.length, hits.length, best.pairs, best.offsetSec);
  return { ...base, classAccuracy: best.pairs.length > 0 ? base.correct / best.pairs.length : null, pairs: best.pairs };
}

export type Confusion = Map<DrumId | "a mais", Map<DrumId | "não ouviu", number>>;

/** Linhas: o que foi pedido. Colunas: o que o detector ouviu. */
export function confusionMatrix(results: { sample: BeatSample; heard: HeardHit[]; score: HitScore }[]): Confusion {
  const matrix: Confusion = new Map();
  const bump = (row: DrumId | "a mais", col: DrumId | "não ouviu") => {
    const cells = matrix.get(row) ?? new Map<DrumId | "não ouviu", number>();
    matrix.set(row, cells.set(col, (cells.get(col) ?? 0) + 1));
  };
  for (const { sample, heard, score } of results) {
    const hits = [...heard].sort((a, b) => a.startSec - b.startSec);
    const byExpected = new Map(score.pairs.map((p) => [p.expected, p.detected]));
    const used = new Set(score.pairs.map((p) => p.detected));
    sample.hits.forEach((h, i) => {
      const match = byExpected.get(i);
      bump(h.drum, match === undefined ? "não ouviu" : hits[match]!.drum);
    });
    hits.forEach((h, i) => { if (!used.has(i)) bump("a mais", h.drum); });
  }
  return matrix;
}

// ---------------------------------------------------------------- pedidos

/** Textos e notas livres: qualquer conteúdo válido serve. */
export const FREE_FIELDS: ReadonlySet<string> = new Set(["name", "question", "notes", "hits"]);

/** Comparação parcial: só confere o que está em wanted. "campo~": [min, max] aceita uma faixa. */
export function matchesArgs(wanted: unknown, actual: unknown): boolean {
  if (typeof wanted === "number") return typeof actual === "number" && Math.abs(wanted - actual) < 0.01;
  if (Array.isArray(wanted)) return Array.isArray(actual) && wanted.length === actual.length && wanted.every((w, i) => matchesArgs(w, actual[i]));
  if (wanted === null || typeof wanted !== "object") return Object.is(wanted, actual);
  if (actual === null || typeof actual !== "object") return false;
  const got = actual as Record<string, unknown>;
  return Object.entries(wanted).every(([key, value]) => {
    if (FREE_FIELDS.has(key) || `${key}~` in wanted) return true;
    if (!key.endsWith("~")) return matchesArgs(value, got[key]);
    const [min, max] = value as [number, number];
    const n = got[key.slice(0, -1)];
    return typeof n === "number" && n >= min && n <= max;
  });
}

const changesVolume = (c: Command): boolean => c.tool === "mix_part" && c.args.volume_change_db !== undefined;

/**
 * "90 BPM em dó maior" pode vir em uma chamada ou em duas: junta as mudanças do mesmo alvo antes de comparar.
 * Duas mudanças relativas de volume se somam na música, então ficam separadas e contam como repetição.
 */
function mergeChanges(commands: Command[]): Command[] {
  const out: Command[] = [];
  for (const c of commands) {
    const i = out.findIndex((o) =>
      (c.tool === "set_song" && o.tool === "set_song") || (c.tool === "mix_part" && o.tool === "mix_part" && c.args.part_id === o.args.part_id && !(changesVolume(c) && changesVolume(o))));
    if (i < 0) out.push(c);
    else out[i] = { tool: c.tool, args: { ...out[i]!.args, ...c.args } } as Command;
  }
  return out;
}

/** Muda a música, o histórico ou para o som. Uma ação dessas fora do pedido é erro; uma pergunta ou um play a mais, não. */
const acts = (c: Command): boolean => isSongCommand(c) || c.tool === "history" || (c.tool === "transport" && c.args.action === "pause");

/** O mesmo id que o app dá a uma parte nova: o Helium pode criar a parte e já mexer nela na mesma resposta. */
function idFor(name: string, song: Song): string {
  const base = name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "parte";
  let id = base;
  for (let n = 2; song.parts.some((p) => p.id === id); n++) id = `${base}-${n}`;
  return id;
}

/** O que se ouve, sem as marcas internas do app: dizer "lá menor" onde já é lá menor muda keySet, mas não a música. */
const audible = ({ keySet: _keySet, keySung: _keySung, ...song }: Song) => ({ ...song, parts: song.parts.map(({ repeatBars: _repeatBars, ...part }) => part) });

/** Como a música soaria depois da chamada, ou null se a chamada não vale. */
function soundAfter(tool: string, args: unknown, song: Song, capture: Capture | undefined) {
  const parsed = parseCommand(tool, args);
  if (!parsed.ok || !isSongCommand(parsed.command)) return null;
  const result = applyCommand(song, parsed.command, { capture, newId: () => "nova" });
  return result.ok ? audible(result.song) : null;
}

const changesNothing = (c: Command, song: Song, capture: Capture | undefined): boolean =>
  isDeepStrictEqual(soundAfter(c.tool, c.args, song, capture), audible(song));

/** Quem pede um arpejo não diz a velocidade. Passos maiores que um tempo já não soam como arpejo. */
const SLOWEST_ARPEGGIO_STEP = 1;

/** Campos que ninguém pediu e que mudam o som: tirando o campo, a música sairia diferente. */
function unaskedFields(wanted: ExpectedCall, command: Command, song: Song, capture: Capture | undefined): string[] {
  const args: Record<string, unknown> = command.args;
  // Quando o Helium compõe, as notas e o jeito de tocar são escolha dele.
  if (args.events_from === "written") return [];
  const asked = wanted.args ?? {};
  const sound = (changed: Record<string, unknown>) => soundAfter(command.tool, { ...args, ...changed }, song, capture);
  const actual = sound({});
  return Object.keys(args).filter((field) => {
    if (field in asked || FREE_FIELDS.has(field)) return false;
    if (field === "step_beats" && "pattern" in asked && Number(args.step_beats) <= SLOWEST_ARPEGGIO_STEP) return false;
    const without = sound({ [field]: undefined });
    if (without === null || isDeepStrictEqual(actual, without)) return false;
    if (field !== "repeat_bars" || !capture) return true;
    // Repetir a frase cantada até o fim do loop é o normal. Só não pode cortar a frase.
    const phrase = phraseBars(capture.notes.length > 0 ? capture.notes : capture.hits, loopBeats(song));
    return !isDeepStrictEqual(actual, sound({ repeat_bars: phrase }));
  });
}

const fits = (wanted: ExpectedCall, c: Command): boolean => wanted.tool === c.tool && matchesArgs(wanted.args ?? {}, c.args);

interface Assignment { missing: ExpectedCall[]; taken: [ExpectedCall, Command][]; left: Command[] }

/** Dá uma chamada diferente a cada chamada esperada, na combinação que atende mais delas. A ordem não importa. */
function assign(wanted: ExpectedCall[], commands: Command[]): Assignment {
  const [first, ...rest] = wanted;
  if (!first) return { missing: [], taken: [], left: commands };
  const skipped = assign(rest, commands);
  let best: Assignment = { ...skipped, missing: [first, ...skipped.missing] };
  for (const c of commands) {
    if (!fits(first, c)) continue;
    const others = assign(rest, commands.filter((o) => o !== c));
    if (others.missing.length < best.missing.length) best = { ...others, taken: [[first, c], ...others.taken] };
  }
  return best;
}

/** Cantar a parte e depois transformá-la em arpejo dá no mesmo que já criá-la como arpejo. */
function joinArpeggio(commands: Command[], song: Song): Command[] {
  const out = [...commands];
  for (const [i, c] of commands.entries()) {
    if (c.tool !== "add_part" || c.args.pattern !== "as_is") continue;
    const id = idFor(c.args.name, song);
    const later = out.findIndex((o, k) => k > i && o.tool === "edit_notes" && o.args.operation === "arpeggiate" && o.args.part_id === id);
    const edit = out[later];
    if (edit?.tool !== "edit_notes") continue;
    out[i] = { tool: "add_part", args: { ...c.args, pattern: edit.args.pattern ?? "arpeggio_up", step_beats: edit.args.step_beats ?? 0.5 } };
    out.splice(later, 1);
    break;
  }
  return out;
}

/** Abaixo disso, a parte nova quase não se ouve. As partes nascem em -6 dB. */
const QUIETEST_DB = -18;

/** "Um baixo gordo" pode vir com um ajuste de som na parte nova. As notas cantadas, o instrumento e o silêncio não são ajuste. */
function tunesNewPart(c: Command, commands: Command[], song: Song): boolean {
  if (c.tool !== "edit_notes" && c.tool !== "mix_part") return false;
  if (song.parts.some((p) => p.id === c.args.part_id)) return false;
  const added = commands.filter((o) => o.tool === "add_part");
  if (added.length === 0) return false;
  if (c.tool === "edit_notes") return added.every((o) => o.args.events_from === "written");
  const { muted, solo, volume_db = -6, volume_change_db = 0 } = c.args;
  return !muted && !solo && volume_db + volume_change_db >= QUIETEST_DB;
}

export interface RequestScore { ok: boolean; reason: string }

export function scoreRequest(sample: RequestSample, calls: ToolCall[], song: Song, capture?: Capture): RequestScore {
  const wrong = (reason: string): RequestScore => ({ ok: false, reason });
  if (calls.length === 0) return wrong("não chamou nenhuma função");
  const parsed: Command[] = [];
  for (const call of calls) {
    const result = parseCommand(call.tool, call.args);
    if (!result.ok) return wrong(`chamada inválida em ${result.tool}: ${result.error}`);
    parsed.push(result.command);
  }
  const commands = joinArpeggio(mergeChanges(parsed), song);
  const attempts = sample.accept.map((alternative) => {
    const wanted = callsOf(alternative);
    const { missing, taken, left } = assign(wanted, commands);
    return {
      wanted, missing,
      unasked: left.filter((c) => acts(c) && !tunesNewPart(c, commands, song) && !changesNothing(c, song, capture)),
      fields: taken.flatMap(([expected, c]) => unaskedFields(expected, c, song, capture)),
    };
  });
  // A alternativa mais próxima da resposta explica melhor o erro.
  const best = attempts.sort((a, b) => a.missing.length - b.missing.length || a.unasked.length - b.unasked.length || a.fields.length - b.fields.length)[0]!;
  if (best.missing.length > 0) {
    const partial = attempts.find((a) => a.missing.length < a.wanted.length);
    if (partial) return wrong(`fez só uma parte do pedido: faltou acertar ${partial.missing.map((m) => m.tool).join(", ")}`);
    const sameTool = commands.some((c) => attempts.some((a) => a.wanted.some((w) => w.tool === c.tool)));
    return wrong(sameTool ? "função certa, valores errados" : "função errada");
  }
  if (best.unasked.length > 0) {
    const repeated = best.unasked.every((c) => best.wanted.some((w) => fits(w, c)));
    return wrong(repeated ? "repetiu a mudança" : `fez algo que não foi pedido: ${best.unasked.map((c) => c.tool).join(", ")}`);
  }
  if (best.fields.length > 0) return wrong(`função certa, mas mudou o que não foi pedido: ${best.fields.join(", ")}`);

  let current = song;
  for (const command of parsed) {
    if (!isSongCommand(command)) continue;
    const newId = () => idFor(command.tool === "add_part" ? command.args.name : "", current);
    const result = applyCommand(current, command, { capture, newId });
    if (!result.ok) return wrong(`a música recusaria: ${result.error}`);
    current = result.song;
  }
  return { ok: true, reason: "certo" };
}

// ---------------------------------------------------------------- metas

export type Verdict = "passou" | "não passou" | "incompleto" | "sem gravações";

/**
 * pending é quanto falta avaliar. Só passa se a meta estiver garantida mesmo que tudo o que falta saia errado,
 * e só reprova se nem acertar todo o resto bastar.
 */
export function judge(correct: number, total: number, pending: number, target: number): Verdict {
  if (total === 0) return "sem gravações";
  const all = total + pending;
  if (correct / all >= target) return "passou";
  return (correct + pending) / all < target ? "não passou" : "incompleto";
}
