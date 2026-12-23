import { midiToHz } from "@songdev/core";
import { clamp, median } from "../dsp.ts";
import type { DetectedNote } from "../types.ts";

/**
 * Quem canta a frase de novo a cada volta do loop erra em lugares diferentes, e a média das voltas fica mais perto do que
 * a pessoa quis cantar. Aqui as voltas são comparadas nota a nota. Se elas são a mesma frase, viram uma só.
 */

/** Duas voltas da mesma frase: erro comum entre notas iguais, em semitons e em segundos, e com que frequência uma delas escapa. */
const PITCH_ERROR = 0.8, TIME_ERROR = 0.14, ACCIDENT = 0.1, ACCIDENT_TIME_ERROR = 0.4;
/** Nota curta erra mais. */
const SHORT_NOTE_SEC = 0.1;
/** O que se espera de duas notas quaisquer: altura espalhada em torno de 7 semitons, e uma nota a cada 0,8 s. */
const STRANGER_PITCH = 7, STRANGER_SEC = 0.8;
/** Notas mais distantes que isto, em segundos, nunca são a mesma. */
const FAR_SEC = 0.8, NEVER = -9;
/** Custo de uma nota sem par. Um som curto conta menos: pode ser só um pedaço da vizinha. */
const LONE_NOTE = 1.5, FULL_NOTE_SEC = 0.2;
/** Quem canta fora do tempo pode fazer uma volta mais depressa que a outra. Por onde a comparação começa, e até onde vai. */
const TEMPOS = [1, 0.84, 1.19] as const, SLOWEST = 0.7, FASTEST = 1.43;
/** Quanto o andamento costuma mudar entre as voltas. */
const TEMPO_CHANGE = 0.1;
const MAX_OFFSET = 1.5;
const ROUNDS = 4;

/** Limites medidos em 198 pares de gravações da mesma pessoa e em frases diferentes da mesma música: semelhança mínima por nota e parte máxima de notas diferentes, na média das voltas. */
const LEAST_LIKENESS = 0.4, MOST_DIFFERENT = 0.35;
/** Poucas notas parecidas podem ser coincidência: semelhança mínima somada em todas as notas. */
const LEAST_PROOF = 4;
/** Quem canta três vezes ou mais pode errar bastante em uma delas. */
const WORST_LIKENESS = 0;
/** Uma nota é diferente quando se afasta mais que isto, em semitons, ou mais que tantas vezes o erro comum da pessoa. */
const DIFFERENT_PITCH = 0.75, DIFFERENT_TIMES = 2.5, LEAST_USUAL = 0.2;
const MIN_NOTES = 3;
/** Uma frase com o dobro do tamanho só vale se as voltas dela forem mais parecidas que isto: a segunda metade era outra coisa. */
const LONGER_PHRASE = 0.8;
/** Quem recomeça a frase pode entrar um pouco antes da volta. */
const EARLY_SEC = 0.15;
/** Uma sobra destas no fim é só a pessoa demorando a parar. */
const LEFTOVER = 2;
/** Com três voltas ou mais, a que se afasta assim das outras, em semitons, errou a nota. */
const OUTLIER = 1.2;

interface Lap {
  /** Para cada nota da frase, a dela nesta volta. */
  pairs: (number | null)[];
  /** Esta volta no relógio da gravação: começo, em segundos desde a primeira nota, e quantas vezes mais lenta que a primeira. */
  shift: number;
  scale: number;
  /** Quantos semitons acima da primeira. */
  offset: number;
  /** Quanto parece a primeira, por nota e na soma de todas. */
  likeness: number;
  proof: number;
  different: number;
  /** Primeira nota depois dela. */
  next: number;
}
export interface Laps {
  /** Quantas notas tem a frase. */
  length: number;
  periodSec: number;
  /** As voltas depois da primeira. */
  others: Lap[];
}

const normal = (x: number, spread: number): number => Math.exp(-0.5 * (x / spread) ** 2) / (spread * Math.sqrt(2 * Math.PI));
const mean = (values: readonly number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;

/** Quanto duas notas parecem a mesma, em log da razão entre "é a mesma" e "é outra qualquer". */
function alike(semitones: number, seconds: number, shortest: number): number {
  if (Math.abs(seconds) > FAR_SEC) return NEVER;
  const spread = PITCH_ERROR * Math.sqrt(1 + SHORT_NOTE_SEC / Math.max(0.05, shortest));
  const pitch = ((1 - ACCIDENT) * normal(semitones, spread) + ACCIDENT / 12) / (2 * normal(semitones, STRANGER_PITCH));
  const time = ((1 - ACCIDENT) * normal(seconds, TIME_ERROR) + ACCIDENT * normal(seconds, ACCIDENT_TIME_ERROR)) * STRANGER_SEC;
  return Math.log(pitch * time);
}

/** Casa a frase, que são as `length` primeiras notas, com a volta que começa na nota `at`. */
function compare(notes: readonly DetectedNote[], length: number, at: number, beginSec: number, periodSec: number): Lap | null {
  const first = notes[0]!.startSec, since = notes.map((note) => note.startSec - first);
  let next = at;
  while (next < notes.length && since[next]! < beginSec + periodSec - EARLY_SEC) next++;
  const count = next - at, wide = count + 1;
  if (count < MIN_NOTES) return null;
  const isLast = next === notes.length;
  const lone = notes.map((note) => LONE_NOTE * Math.min(1, note.durationSec / FULL_NOTE_SEC));
  // Quem para no meio da frase não errou as notas que não cantou.
  const expected = isLast ? count : Math.max(length, count);

  let best: Omit<Lap, "different"> | null = null;
  for (const tempo of TEMPOS) {
    let shift = tempo === 1 ? beginSec : since[at]!, scale: number = tempo, offset = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const likeness = (i: number, j: number): number => {
        const a = notes[i]!, b = notes[at + j]!;
        return alike(b.midi - offset - a.midi, (since[at + j]! - shift) / scale - since[i]!, Math.min(a.durationSec, b.durationSec));
      };
      // Tabela de alinhamento: em cada casa, o melhor total até ali e de onde ele veio.
      const total = new Float64Array((length + 1) * wide), from = new Uint8Array((length + 1) * wide);
      const [PAIR, PHRASE, LAP] = [1, 2, 3];
      for (let i = 0; i <= length; i++) for (let j = 0; j <= count; j++) {
        if (i === 0 && j === 0) continue;
        const cell = i * wide + j;
        const skipPhrase = i === 0 ? -Infinity : total[cell - wide]! - (isLast && j === count ? 0 : lone[i - 1]!);
        const skipLap = j === 0 ? -Infinity : total[cell - 1]! - lone[at + j - 1]!;
        const pair = i === 0 || j === 0 ? -Infinity : total[cell - wide - 1]! + likeness(i - 1, j - 1);
        total[cell] = Math.max(pair, skipPhrase, skipLap);
        from[cell] = total[cell] === pair ? PAIR! : total[cell] === skipPhrase ? PHRASE! : LAP!;
      }
      const pairs = new Array<number | null>(length).fill(null), both: [number, number][] = [];
      for (let i = length, j = count; i > 0 || j > 0;) {
        const step = from[i * wide + j];
        if (step === PAIR) { pairs[--i] = at + --j; both.unshift([i, at + j]); } else if (step === PHRASE) i--; else j--;
      }
      const lap = { pairs, shift, scale, offset, likeness: total.at(-1)! / expected, proof: total.at(-1)!, next };
      if (!best || lap.likeness > best.likeness) best = lap;
      if (both.length < MIN_NOTES) break;

      // Com os pares na mão, acerta a afinação e o andamento desta volta, e compara de novo.
      offset = clamp(median(both.map(([a, b]) => notes[b]!.midi - notes[a]!.midi)), -MAX_OFFSET, MAX_OFFSET);
      const x = both.map(([a]) => since[a]!), y = both.map(([, b]) => since[b]!), midX = mean(x), midY = mean(y);
      const trust = (TIME_ERROR / TEMPO_CHANGE) ** 2, spread = x.reduce((sum, v) => sum + (v - midX) ** 2, trust);
      scale = clamp(x.reduce((sum, v, k) => sum + (v - midX) * (y[k]! - midY), trust) / spread, SLOWEST, FASTEST);
      shift = midY - scale * midX;
    }
  }
  if (!best) return null;
  const { pairs, offset } = best;
  const errors = pairs.flatMap((j, i) => (j === null ? [] : [Math.abs(notes[j]!.midi - offset - notes[i]!.midi)]));
  const allowed = Math.max(DIFFERENT_PITCH, DIFFERENT_TIMES * Math.max(LEAST_USUAL, 1.48 * median(errors)));
  return { ...best, different: 1 - errors.filter((error) => error < allowed).length / (isLast ? Math.min(count, length) : expected) };
}

/** Procura a frase que a pessoa repetiu a cada volta. Devolve null se ela cantou uma vez só ou seguiu com outra coisa. */
export function findLaps(notes: readonly DetectedNote[], loopSec: number): Laps | null {
  if (notes.length < 2 * MIN_NOTES || !(loopSec > 0)) return null;
  const first = notes[0]!.startSec, sung = notes.at(-1)!.startSec - first;
  let best: Laps | null = null, enough = 0;
  // Uma frase maior que o loop também pode se repetir.
  for (let periodSec = loopSec; periodSec <= sung; periodSec *= 2) {
    const length = notes.findIndex((note) => note.startSec - first >= periodSec - EARLY_SEC);
    if (length < MIN_NOTES) continue;
    const others: Lap[] = [];
    let at = length;
    while (at < notes.length) {
      const lap = compare(notes, length, at, periodSec * (others.length + 1), periodSec);
      if (!lap || lap.likeness < WORST_LIKENESS) break;
      others.push(lap);
      at = lap.next;
    }
    if (others.length === 0 || notes.length - at > LEFTOVER) continue;
    const likeness = mean(others.map((lap) => lap.likeness)), different = mean(others.map((lap) => lap.different));
    const proof = others.reduce((sum, lap) => sum + lap.proof, 0);
    if (likeness >= Math.max(LEAST_LIKENESS, enough) && proof >= LEAST_PROOF && different <= MOST_DIFFERENT) best = { length, periodSec, others };
    enough = likeness + LONGER_PHRASE;
  }
  return best;
}

/** Junta as voltas em uma frase só. A nota i do resultado é a nota i da primeira volta, corrigida pelas outras. */
export function joinLaps(notes: readonly DetectedNote[], { length, periodSec, others }: Laps): DetectedNote[] {
  const first = notes[0]!.startSec;
  // Cada volta errou a afinação, o ponto de entrada e o andamento de um jeito.
  const tuning = mean([0, ...others.map((lap) => lap.offset)]);
  const shift = mean([0, ...others.map((lap, k) => lap.shift - periodSec * (k + 1))]), scale = mean([1, ...others.map((lap) => lap.scale)]);
  const joined = notes.slice(0, length).map((own, i): DetectedNote => {
    const takes = [{ note: own, midi: own.midi, at: own.startSec - first, lasts: own.durationSec }];
    for (const lap of others) {
      const note = notes[lap.pairs[i] ?? -1];
      if (note) takes.push({ note, midi: note.midi - lap.offset, at: (note.startSec - first - lap.shift) / lap.scale, lasts: note.durationSec / lap.scale });
    }
    const middle = median(takes.map((take) => take.midi));
    const agreed = takes.length > 2 ? takes.filter((take) => Math.abs(take.midi - middle) < OUTLIER) : takes;
    const weights = agreed.map((take) => 1 / (1 + 0.22 / Math.max(0.05, take.lasts)));
    const midi = tuning + agreed.reduce((sum, take, k) => sum + take.midi * weights[k]!, 0) / weights.reduce((sum, w) => sum + w, 0);
    return {
      midi, hz: midiToHz(midi),
      startSec: Math.max(0, first + shift + scale * mean(takes.map((take) => take.at))), durationSec: scale * mean(takes.map((take) => take.lasts)),
      confidence: mean(takes.map((take) => take.note.confidence)), level: mean(takes.map((take) => take.note.level)),
    };
  });
  // A voz é uma só: uma nota acaba onde a seguinte começa.
  joined.forEach((note, i) => {
    const before = joined[i - 1];
    if (!before) return;
    note.startSec = Math.max(note.startSec, before.startSec + 0.01);
    before.durationSec = Math.min(before.durationSec, note.startSec - before.startSec);
  });
  return joined;
}
