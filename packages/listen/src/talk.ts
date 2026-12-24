import { hzToMidi } from "@songdev/core";
import { clamp, quantile } from "./dsp.ts";
import { HOP_SEC } from "./pitch.ts";
import { CENTER, HIDDEN, OUT, SCALE } from "./talk-weights.ts";
import type { DetectedNote, PitchFrame } from "./types.ts";

/**
 * Separa a fala do canto em uma mesma gravação: "quero uma guitarra dedilhando assim: da da da".
 * Uma rede bem pequena diz, a cada 50 ms, o quanto o som em volta parece canto. Depois vale o corte que explica melhor a gravação toda.
 */

export type Span = readonly [fromSec: number, toSec: number];
export interface Talk {
  /** Onde a pessoa falou. Vazio se foi tudo canto. */
  spoken: readonly Span[];
  /** Onde ela cantou, ou null se foi tudo fala. */
  sung: Span | null;
  /** O quanto separar explica melhor que "foi tudo canto". Abaixo de `SURE`, pode ter sido só canto. */
  margin: number;
}
/** Nas gravações de teste, nenhum canto separado por engano passou de 10. */
export const SURE = 12;

/** A rede olha de 5 em 5 quadros. */
const HOP = 5;
/** Metade das duas janelas em volta de cada ponto, em quadros. */
const REACHES = [35, 90] as const;
/** Volume, em relação ao trecho forte, a partir do qual há som e há voz com altura. */
const SOUND = 0.06, VOICED = 0.04;
/** Um canto precisa sustentar isto, e uma fala também: menos que isso é um "é" ou uma tosse. */
const MIN_TALK_SEC = 0.8, MIN_SONG_SEC = 1.2;
/** Com menos voz que isto não há fala nem canto, só ruído. */
const MIN_VOICE_SEC = 0.4;
/** Pontos a favor do canto por passo, no máximo. */
const VOTE = 0.25, MAX_LOGIT = 3;
/** Preço de cada corte. Separar um canto por engano é pior que deixar passar uma fala, por isso "tudo canto" sai de graça. */
const CUT = 8, SONG_FIRST = 3, ALL_TALK = 14;
/** Entre falar e cantar quase sempre há uma pausa. Cortar no meio do som custa isto. */
const NO_PAUSE = 8, FULL_PAUSE_SEC = 0.25;
/** A nota pode começar um pouco antes de o volume subir. */
const LEAD_SEC = 0.05;

/** Soma de tudo que veio antes de cada posição: dá a soma de qualquer trecho com uma conta só. */
function running(count: number, at: (i: number) => number): Float64Array {
  const sums = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) sums[i + 1] = sums[i]! + at(i);
  return sums;
}

type Average = (center: number, reach: number) => number;
/** Média de `value` em volta de um quadro, contando só os quadros em que `counts` é 1. NaN se nenhum conta. */
function averager(length: number, value: (i: number) => number, counts: (i: number) => number): Average {
  const weights = running(length, counts), sums = running(length, (i) => (counts(i) > 0 ? value(i) : 0));
  return (center, reach) => {
    const from = Math.max(0, center - reach), to = Math.min(length, center + reach + 1), weight = weights[to]! - weights[from]!;
    return weight > 0 ? (sums[to]! - sums[from]!) / weight : NaN;
  };
}
const spread = (mean: number, square: number): number => Math.sqrt(Math.max(0, square - mean * mean));

interface Look { logits: Float64Array; sound: Float64Array }

/** O quanto cada ponto parece canto (positivo) ou fala (negativo), e quanto som há nele. */
function look(frames: readonly PitchFrame[], notes: readonly DetectedNote[], loud: number): Look {
  const n = frames.length;
  const active = Uint8Array.from(frames, (f) => (f.rms > loud * SOUND ? 1 : 0));
  const voiced = Uint8Array.from(frames, (f) => (f.hz !== null && f.rms > loud * VOICED ? 1 : 0));
  const midi = Float64Array.from(frames, (f) => (f.hz === null ? 0 : hzToMidi(f.hz)));
  const pitch = running(n, (i) => midi[i]! * voiced[i]!), known = running(n, (i) => voiced[i]!);
  const level = (from: number, to: number) => {
    const a = clamp(from, 0, n), b = clamp(to, 0, n), count = known[b]! - known[a]!;
    return count >= (b - a) * 0.6 && count > 0 ? (pitch[b]! - pitch[a]!) / count : NaN;
  };
  /** Quanto a altura muda de um lado ao outro do quadro. Com 180 ms de cada lado o vibrato se anula; com 50 ms, aparece. */
  const change = (reach: number) => Float64Array.from(frames, (_, i) => (voiced[i] ? Math.abs(level(i, i + reach) - level(i - reach, i)) : NaN));
  const slow = change(18), fast = change(5);
  const has = (values: Float64Array) => (i: number) => (Number.isNaN(values[i]) ? 0 : 1);

  const noteLength = new Float64Array(n), inNote = new Uint8Array(n);
  for (const { startSec, durationSec } of notes) {
    const from = Math.trunc(startSec / HOP_SEC), to = Math.min(n, Math.trunc((startSec + durationSec) / HOP_SEC) + 1);
    noteLength.fill(Math.log(Math.min(durationSec, 1.5) / 0.07), from, to);
    inNote.fill(1, from, to);
  }
  const runLength = new Float64Array(n);
  for (let from = 0; from < n; from++) {
    if (!voiced[from]) continue;
    let to = from;
    while (to < n && voiced[to]) to++;
    runLength.fill(Math.log(Math.min(to - from, 200)), from, to);
    from = to;
  }
  const db = Float64Array.from(frames, (f) => 20 * Math.log10(Math.max(f.rms, loud * 0.03) / loud));

  const always = () => 1, isVoiced = (i: number) => voiced[i]!, isActive = (i: number) => active[i]!;
  const voicing = averager(n, isVoiced, isActive), calm = averager(n, (i) => (slow[i]! < 0.25 ? 1 : 0), has(slow)), glide = averager(n, (i) => Math.min(slow[i]!, 3), has(slow));
  const shake = averager(n, (i) => Math.min(fast[i]!, 1), has(fast)), still = averager(n, (i) => (fast[i]! < 0.12 ? 1 : 0), has(fast));
  const length = averager(n, (i) => noteLength[i]!, (i) => inNote[i]!), run = averager(n, (i) => runLength[i]!, isVoiced);
  const volume = averager(n, (i) => db[i]!, always), volumeSquare = averager(n, (i) => db[i]! ** 2, always), noted = averager(n, (i) => inNote[i]!, isActive);
  const height = averager(n, (i) => midi[i]!, isVoiced), heightSquare = averager(n, (i) => midi[i]! ** 2, isVoiced), sounding = averager(n, isActive, always);

  const steps = Math.ceil(n / HOP), logits = new Float64Array(steps), sound = new Float64Array(steps);
  for (let s = 0; s < steps; s++) {
    const i = s * HOP;
    sound[s] = sounding(i, 10);
    logits[s] = singing(REACHES.flatMap((r) => [
      voicing(i, r), calm(i, r), glide(i, r), shake(i, r), still(i, r), length(i, r), run(i, r),
      spread(volume(i, r), volumeSquare(i, r)) / 10, noted(i, r), spread(height(i, r), heightSquare(i, r)) / 4,
    ]));
  }
  return { logits, sound };
}

/** A rede: 20 medidas, 6 neurônios, uma saída. Medida que não existe (NaN) não opina. */
function singing(measures: readonly number[]): number {
  const inputs = measures.map((value, i) => (Number.isNaN(value) ? 0 : clamp((value - CENTER[i]!) / SCALE[i]!, -4, 4)));
  return HIDDEN.reduce((sum, weights, h) => sum + OUT[h]! * Math.tanh(weights.reduce((total, weight, i) => total + weight * (inputs[i] ?? 1), 0)), OUT[HIDDEN.length]!);
}

/** A pausa em volta de cada ponto de corte: quanto dura e onde acaba, em segundos. */
function pausesAt(frames: readonly PitchFrame[], loud: number, steps: number): { length: number; end: number }[] {
  const n = frames.length, length = new Float64Array(n + 1), end = Float64Array.from({ length: n + 1 }, (_, i) => i);
  for (let from = 0; from < n; from++) {
    if (frames[from]!.rms > loud * SOUND) continue;
    let to = from;
    while (to < n && frames[to]!.rms <= loud * SOUND) to++;
    length.fill(to - from, from, to + 1);
    end.fill(to, from, to + 1);
    from = to;
  }
  return Array.from({ length: steps + 1 }, (_, s) => {
    let best = Math.min(s * HOP, n);
    for (let i = Math.max(0, best - 2), last = Math.min(n, best + 2); i <= last; i++) if (length[i]! > length[best]!) best = i;
    return { length: length[best]! * HOP_SEC, end: end[best]! * HOP_SEC };
  });
}

/** Acha onde a pessoa falou e onde cantou: tudo canto, tudo fala, fala e canto, canto e fala, ou fala dos dois lados do canto. */
export function findTalk(frames: readonly PitchFrame[], notes: readonly DetectedNote[]): Talk {
  const end = frames.length * HOP_SEC, loud = quantile(frames.map((f) => f.rms), 0.95) + 1e-9;
  const allSong: Talk = { spoken: [], sung: [0, end], margin: 0 };
  if (frames.filter((f) => f.hz !== null && f.rms > loud * VOICED).length * HOP_SEC < MIN_VOICE_SEC) return allSong;
  const { logits, sound } = look(frames, notes, loud), steps = logits.length;
  const song = running(steps, (s) => clamp(logits[s]!, -MAX_LOGIT, MAX_LOGIT) * Math.min(sound[s]! * 1.5, 1) * VOTE);
  const heard = running(steps, (s) => sound[s]! * HOP * HOP_SEC), all = song[steps]!, allHeard = heard[steps]!;
  const pauses = pausesAt(frames, loud, steps), cost = pauses.map((p) => NO_PAUSE * (1 - Math.min(p.length / FULL_PAUSE_SEC, 1)));

  // O valor de um trecho é a soma dos votos nele, com o sinal trocado na fala.
  let best = { value: all, from: 0, to: steps };
  const consider = (value: number, from: number, to: number) => { if (value > best.value) best = { value, from, to }; };
  consider(-all - ALL_TALK, steps, steps);
  /** O melhor começo de canto até aqui, com a fala que veio antes dele. */
  let start = { value: -Infinity, at: 0 }, next = 0;
  for (let cut = 0; cut <= steps; cut++) {
    while (next < cut && heard[cut]! - heard[next]! >= MIN_SONG_SEC) {
      const value = -2 * song[next]! - cost[next]!;
      if (heard[next]! >= MIN_TALK_SEC && value > start.value) start = { value, at: next };
      next++;
    }
    const before = heard[cut]!, after = allHeard - before;
    if (before >= MIN_TALK_SEC && after >= MIN_SONG_SEC) consider(all - 2 * song[cut]! - cost[cut]! - CUT, cut, steps);
    if (after < MIN_TALK_SEC) continue;
    if (before >= MIN_SONG_SEC) consider(2 * song[cut]! - all - cost[cut]! - CUT - SONG_FIRST, 0, cut);
    consider(start.value + 2 * song[cut]! - all - cost[cut]! - 2 * CUT - SONG_FIRST, start.at, cut);
  }

  const { from, to, value } = best, margin = value - all;
  if (from === 0 && to === steps) return allSong;
  if (from === to) return { spoken: [[0, end]], sung: null, margin };
  const cutAt = (step: number) => clamp(pauses[step]!.end - LEAD_SEC, 0, end);
  const begins = from > 0 ? cutAt(from) : 0, ends = to < steps ? cutAt(to) : end;
  return { spoken: [...(from > 0 ? [[0, begins] as const] : []), ...(to < steps ? [[ends, end] as const] : [])], sung: [begins, ends], margin };
}
