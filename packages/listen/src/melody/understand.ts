import { TONICS, type Key } from "@songdev/core";
import { clamp } from "../dsp.ts";
import type { DetectedNote } from "../types.ts";
import { fragmentChances } from "./fragments.ts";
import { intervalCosts, MAX_INTERVAL, middleOf, NO_INTERVAL, NO_STEP, remember, stepCosts, STEPS } from "./network.ts";

/**
 * Entende a melodia que a pessoa quis cantar, mesmo fora do tom e do tempo.
 *
 * Várias explicações do canto correm lado a lado, da primeira à última nota. Cada uma paga por dois tipos de
 * estranheza: o quanto o canto se afasta dela e o quanto ela é incomum como música. A afinação e o andamento da pessoa
 * podem mudar aos poucos, e o tamanho normal dos erros é medido nela mesma: quem canta preciso é corrigido menos.
 */

export interface ReadingOptions {
  bpm: number;
  /** Tom da música. Sem ele, a melodia vale em qualquer transposição, e a primeira nota decide qual. */
  key?: Key | undefined;
  /** Batida do loop na primeira amostra, já descontado o atraso do microfone. */
  startBeat: number;
  /** A gravação começou na contagem: nada vem antes do tempo 0. */
  fromStart?: boolean | undefined;
}

/** Tempos em semicolcheias, contados do início do loop. */
export interface ReadNote {
  /** Número da nota ouvida que deu origem a esta. */
  source: number;
  midi: number;
  step: number;
  /** Quanto a pessoa entrou depois (+) ou antes (-) do próprio pulso. */
  late: number;
  length: number;
  /** De 0 a 1: chance de a altura pretendida ser esta. */
  sure: number;
  /** Outras alturas possíveis, da mais para a menos provável. */
  others: number[];
}
export interface Reading {
  notes: ReadNote[];
  /** Andamento em que a pessoa cantou. */
  bpm: number;
}

const STEPS_PER_BAR = 16;

/** Valores ajustados em gravações reais, puras e com erros de altura e de tempo a mais. Custos em -log de probabilidade. */
export const TUNING = {
  /** Quantas explicações seguem vivas. */
  beam: 60,
  /** Peso do que a rede aprendeu sobre ritmo e sobre intervalos, e do lugar em que melodias começam. */
  rhythm: 0.9, melody: 1, start: 0.6,
  /** Erro de tempo comum, em segundos, e quantas notas esta opinião inicial vale. */
  timeError: 0.04, timeTrust: 3,
  /** O andamento varia, esperas longas erram mais e o pulso da pessoa escorrega (em segundos por raiz de passo). */
  tempoDrift: 0.02, waitError: 0.03, beatSlip: 0.012,
  /** Quanto o andamento da pessoa costuma diferir do andamento da música. */
  tempoRange: 0.15,
  /** Erros grandes demais para o jeito da pessoa ainda acontecem nesta proporção. */
  timeAccident: 0.02, pitchAccident: 0.02,
  /** Distância comum entre o pulso da pessoa e os cliques, em segundos, e quanto cada nota pesa nisso. */
  clickError: 0.2, clickPull: 0.1,
  /** Erro de altura comum, em semitons. Notas curtas erram mais, e a afinação escorrega de nota em nota. */
  pitchError: 0.32, pitchTrust: 3, shortNote: 0.1, pitchDrift: 0.12, firstOffset: 0.35,
  /** Custo de dizer que um som ouvido não é nota. */
  fragment: 1, fragmentBase: 4,
  key: 0.6,
  /** Quanto maior, mais dúvida é admitida. Medido para que `sure` bata com a taxa real de acerto. */
  doubt: 2,
};
export type Tuning = typeof TUNING;

/** Onde as melodias começam no compasso e que graus elas usam, em -log da frequência nas mesmas músicas da rede. */
const START_COST = [1.46, 4.53, 2.72, 4.32, 2.82, 4.63, 2.15, 3.89, 2.48, 4.66, 2.7, 4.2, 2.14, 4.06, 2.06, 3.39];
const DEGREE_COST = [1.71, 6.22, 1.81, 6.29, 1.71, 2.75, 6.28, 1.9, 5.76, 1.77, 6.4, 2.52];
const USUAL_DEGREE_COST = 1.9;

/** Uma explicação pior que a melhor por mais que isto não volta a ganhar. */
const GIVE_UP = 14;
const MAX_FRAGMENTS_IN_ROW = 4;
/** Explicações quase iguais dali em diante. Guardar duas dá outras leituras para escolher no fim. */
const TWINS = 2;
/** No lugar do passo: o som não é nota, ou a melodia só começa agora. */
const FRAGMENT = 0, BEGIN = -1;
const LONG_STEP_COST = 0.1, WIDE_INTERVAL_COST = 0.3;
/** Um acidente não ensina nada sobre a pessoa: em desvios padrão e em semitons. */
const TIME_ACCIDENT = 4, PITCH_ACCIDENT = 1.6;
const ACCIDENT_TIME_DENSITY = 0.4, ACCIDENT_PITCH_DENSITY = 0.15;

/** Uma explicação do canto até a nota ouvida `source`. */
interface Path {
  cost: number;
  previous: Path | null;
  source: number;
  position: number;
  step: number;
  interval: number;
  midi: number;
  fragments: number;
  /** Pulso da pessoa: instante desta nota no pulso, duração do passo e as incertezas dos dois. */
  beatSec: number; stepSec: number; beatVar: number; beatStepVar: number; stepVar: number;
  /** Afinação da pessoa em relação ao padrão. */
  offset: number; offsetVar: number;
  /** Quanto ela costuma errar: número de notas e soma dos quadrados, já com a opinião inicial. */
  timeCount: number; timeSum: number; pitchCount: number; pitchSum: number;
  memory: Memory | null;
}
interface Memory { state: Float32Array; steps: Float32Array; middle: Float32Array; intervals: Map<number, Float32Array> }

const intervalIndex = (semitones: number): number => clamp(semitones, -MAX_INTERVAL, MAX_INTERVAL) + MAX_INTERVAL;
const stepIndex = (steps: number): number => Math.min(STEPS, steps) - 1;
const placeOf = (position: number): number => ((position % STEPS_PER_BAR) + STEPS_PER_BAR) % STEPS_PER_BAR;

const logGammas = new Map<number, number>([[0.5, Math.log(Math.PI) / 2], [1, 0]]);
/** log da função gama para múltiplos de 0,5. */
function logGamma(x: number): number {
  let value = logGammas.get(x);
  if (value === undefined) logGammas.set(x, (value = Math.log(x - 1) + logGamma(x - 1)));
  return value;
}
/** Custo de um erro quando o tamanho normal dele ainda está sendo aprendido (t de Student), com espaço para acidentes. */
function errorCost(error: number, count: number, sum: number, spread: number, accident: number, density: number): number {
  const scale = 2 * sum * spread;
  const cost = 0.5 * Math.log(Math.PI * scale) + logGamma(count) - logGamma(count + 0.5) + (count + 0.5) * Math.log(1 + error ** 2 / scale);
  return -Math.log((1 - accident) * Math.exp(-cost) + accident * density);
}

function memoryOf(path: Path): Memory {
  if (path.memory) return path.memory;
  const place = placeOf(path.position);
  const state = remember(path.previous?.memory?.state ?? null, path.interval, path.step, place);
  return (path.memory = { state, steps: stepCosts(state, place), middle: middleOf(state), intervals: new Map() });
}

/** As contas de uma gravação. */
class Listener {
  private readonly root: number;
  private readonly clickStepSec: number;
  private readonly fragmentCost: number[];
  private readonly noteCost: number[];

  constructor(private readonly notes: readonly DetectedNote[], private readonly options: ReadingOptions, private readonly t: Tuning) {
    const { key, bpm } = options;
    // Um tom menor usa as notas do maior relativo, três semitons acima. Os graus contam a partir dele.
    this.root = key ? TONICS.indexOf(key.tonic) + (key.mode === "minor" ? 3 : 0) : 0;
    this.clickStepSec = 60 / bpm / 4;
    const chances = fragmentChances(notes);
    this.fragmentCost = chances.map((c) => t.fragmentBase - t.fragment * Math.log(c));
    this.noteCost = chances.map((c) => -t.fragment * Math.log(1 - c));
  }

  private blur(note: DetectedNote): number {
    return 1 + this.t.shortNote / Math.max(0.05, note.durationSec);
  }
  private degreeCost(midi: number): number {
    return this.options.key ? this.t.key * (DEGREE_COST[(midi - this.root + 120) % 12]! - USUAL_DEGREE_COST) : 0;
  }
  /** Lugar da nota segundo os cliques, em passos. */
  private clicked(note: DetectedNote): number {
    const step = this.options.startBeat * 4 + note.startSec / this.clickStepSec;
    return this.options.fromStart ? Math.max(0, step) : step;
  }
  private clickErrors(note: DetectedNote, position: number): number {
    return ((position - this.clicked(note)) * this.clickStepSec) / this.t.clickError;
  }

  /** Incerteza sobre o pulso `step` passos adiante. */
  private aheadVar(p: Path, step: number): number {
    const { beatSlip, waitError } = this.t;
    return p.beatVar + 2 * step * p.beatStepVar + step ** 2 * p.stepVar + step * beatSlip ** 2 + (waitError * step * p.stepSec) ** 2;
  }
  private waitCost(path: Path, i: number, step: number): number {
    const { t } = this, note = this.notes[i]!;
    const error = note.startSec - path.beatSec - step * path.stepSec;
    const timing = errorCost(error, path.timeCount, path.timeSum, 1 + (this.aheadVar(path, step) * path.timeCount) / path.timeSum, t.timeAccident, ACCIDENT_TIME_DENSITY);
    const pull = 0.5 * t.clickPull * Math.min(4, this.clickErrors(note, path.position + step) ** 2);
    return timing + pull + t.rhythm * (memoryOf(path).steps[stepIndex(step)]! + LONG_STEP_COST * Math.max(0, step - STEPS + 1));
  }
  private pitchCost(path: Path, i: number, midi: number): number {
    const { t } = this, note = this.notes[i]!;
    const spread = this.blur(note) + ((path.offsetVar + t.pitchDrift ** 2) * path.pitchCount) / path.pitchSum;
    return errorCost(note.midi - midi - path.offset, path.pitchCount, path.pitchSum, spread, t.pitchAccident, ACCIDENT_PITCH_DENSITY) + this.degreeCost(midi);
  }
  private jumpCost(path: Path, step: number, midi: number): number {
    const memory = memoryOf(path), place = placeOf(path.position + step), jump = midi - path.midi;
    const id = stepIndex(step) * STEPS_PER_BAR + place;
    let costs = memory.intervals.get(id);
    if (!costs) memory.intervals.set(id, (costs = intervalCosts(memory.middle, stepIndex(step), place)));
    return this.t.melody * (costs[intervalIndex(jump)]! + WIDE_INTERVAL_COST * Math.max(0, Math.abs(jump) - MAX_INTERVAL));
  }

  /** A primeira nota de verdade, em `position`. */
  begin(i: number, position: number, midi: number): Path {
    const { t } = this, note = this.notes[i]!, error = note.midi - midi;
    const offsetVar = t.firstOffset ** 2, spread = offsetVar + t.pitchError ** 2 * this.blur(note), pull = offsetVar / spread;
    return {
      cost: this.noteCost[i]! + t.start * START_COST[placeOf(position)]! + 0.5 * this.clickErrors(note, position) ** 2 + this.degreeCost(midi) + (0.5 * error ** 2) / spread,
      previous: null, source: i, position, step: NO_STEP, interval: NO_INTERVAL, midi, fragments: 0,
      beatSec: note.startSec, stepSec: this.clickStepSec, beatVar: t.timeError ** 2, beatStepVar: 0, stepVar: (t.tempoRange * this.clickStepSec) ** 2,
      offset: pull * error, offsetVar: offsetVar * (1 - pull),
      timeCount: t.timeTrust, timeSum: t.timeTrust * t.timeError ** 2, pitchCount: t.pitchTrust, pitchSum: t.pitchTrust * t.pitchError ** 2,
      memory: null,
    };
  }

  /** Aceita a nota e atualiza o que se sabe da pessoa: pulso, afinação e tamanho dos erros (filtro de Kalman). */
  advance(path: Path, i: number, step: number, midi: number, cost = path.cost + this.noteCost[i]! + this.waitCost(path, i, step) + this.pitchCost(path, i, midi) + this.jumpCost(path, step, midi)): Path {
    const { t } = this, note = this.notes[i]!;
    const next: Path = { ...path, cost, previous: path, source: i, position: path.position + step, step: stepIndex(step), interval: intervalIndex(midi - path.midi), midi, fragments: 0, memory: null };

    const timeVar = path.timeSum / path.timeCount, ahead = this.aheadVar(path, step), total = ahead + timeVar;
    const late = note.startSec - path.beatSec - step * path.stepSec, shared = path.beatStepVar + step * path.stepVar;
    next.stepVar = path.stepVar + (t.tempoDrift * path.stepSec) ** 2;
    if (Math.abs(late) > TIME_ACCIDENT * Math.sqrt(total)) next.beatSec = note.startSec;
    else {
      next.beatSec = note.startSec - (timeVar / total) * late;
      next.stepSec = path.stepSec + (shared / total) * late;
      next.stepVar -= shared ** 2 / total;
      next.timeCount += 0.5;
      next.timeSum += (0.5 * late ** 2 * timeVar) / total;
    }
    next.beatVar = (ahead * timeVar) / total;
    next.beatStepVar = (shared * timeVar) / total;

    const error = note.midi - midi - path.offset;
    next.offsetVar = path.offsetVar + t.pitchDrift ** 2;
    if (Math.abs(error) <= PITCH_ACCIDENT) {
      const pitchVar = path.pitchSum / path.pitchCount, spread = next.offsetVar + pitchVar * this.blur(note), pull = next.offsetVar / spread;
      next.offset += pull * error;
      next.offsetVar *= 1 - pull;
      next.pitchCount += 0.5;
      next.pitchSum += (0.5 * error ** 2 * pitchVar) / spread;
    }
    return next;
  }

  private beginnings(i: number): Path[] {
    const nearest = Math.round(this.notes[i]!.midi), from = Math.round(this.clicked(this.notes[i]!)) - STEPS_PER_BAR / 2;
    // Sem tom, começar um semitom acima seria a mesma melodia, só que transposta.
    const pitches = this.options.key ? [nearest - 1, nearest, nearest + 1] : [nearest];
    return Array.from({ length: STEPS_PER_BAR }, (_, k) => from + k)
      .filter((position) => !this.options.fromStart || position >= 0)
      .flatMap((position) => pitches.map((midi) => this.begin(i, position, midi)));
  }

  /** As melhores explicações da gravação inteira, da mais para a menos provável. */
  explain(): Path[] {
    let paths = this.beginnings(0), skipped = this.fragmentCost[0]!;
    for (let i = 1; i < this.notes.length; i++) {
      // Primeiro só os custos. A explicação completa nasce depois, para as poucas que ficam.
      const offers: { cost: number; path: Path; step: number; midi: number }[] = [];
      let best = Infinity;
      const offer = (cost: number, path: Path, step: number, midi: number): void => {
        if (cost > best + GIVE_UP) return;
        best = Math.min(best, cost);
        offers.push({ cost, path, step, midi });
      };
      if (i < MAX_FRAGMENTS_IN_ROW) for (const path of this.beginnings(i)) offer((path.cost += skipped), path, BEGIN, path.midi);
      skipped += this.fragmentCost[i]!;
      for (const path of paths) {
        if (path.fragments < MAX_FRAGMENTS_IN_ROW) offer(path.cost + this.fragmentCost[i]!, path, 0, path.midi);
        const center = Math.round(this.notes[i]!.midi - path.offset);
        const pitches = [0, 1, 2, 3, 4].map((k) => ({ midi: center - 2 + k, cost: this.pitchCost(path, i, center - 2 + k) }));
        const cheapest = Math.min(...pitches.map((p) => p.cost));
        const around = (this.notes[i]!.startSec - path.beatSec) / path.stepSec;
        for (let step = Math.max(1, Math.floor(around) - 1); step <= Math.ceil(around) + 1; step++) {
          const cost = path.cost + this.noteCost[i]! + this.waitCost(path, i, step);
          if (cost + cheapest > best + GIVE_UP) continue;
          for (const pitch of pitches) offer(cost + pitch.cost + this.jumpCost(path, step, pitch.midi), path, step, pitch.midi);
        }
      }
      offers.sort((a, b) => a.cost - b.cost);
      const seen = new Map<number, number>();
      paths = [];
      for (const { cost, path, step, midi } of offers) {
        if (paths.length >= this.t.beam || cost > best + GIVE_UP) break;
        const fragments = step === FRAGMENT ? path.fragments + 1 : 0;
        const place = placeOf(path.position + Math.max(0, step)), last = step > 0 ? stepIndex(step) : path.step, interval = step > 0 ? intervalIndex(midi - path.midi) : path.interval;
        const situation = (((place * (NO_STEP + 1) + last) * 128 + midi) * (NO_INTERVAL + 1) + interval) * (MAX_FRAGMENTS_IN_ROW + 1) + fragments;
        const twins = seen.get(situation) ?? 0;
        if (twins >= TWINS) continue;
        seen.set(situation, twins + 1);
        paths.push(step > 0 ? this.advance(path, i, step, midi, cost) : step === FRAGMENT ? { ...path, cost, fragments } : path);
      }
    }
    return paths;
  }

  /** A leitura que uma explicação conta, com a dúvida de cada nota. */
  read(end: Path): Reading {
    const chain: Path[] = [];
    for (let p: Path | null = end; p; p = p.previous) chain.unshift(p);
    const notes = chain.map((p, k): ReadNote => {
      const note = this.notes[p.source]!, next = chain[k + 1];
      const sung = note.durationSec / p.stepSec, room = next ? next.position - p.position : Infinity;
      return {
        source: p.source, midi: p.midi, step: p.position,
        late: clamp((note.startSec - p.beatSec) / p.stepSec, -0.5, 0.5),
        // Quem para antes da próxima nota quase sempre só respirou.
        length: sung >= room / 2 ? room : clamp(Math.round(sung), 1, room),
        ...this.doubt(chain, k),
      };
    });
    return { notes, bpm: this.sungBpm(chain) };
  }

  /** Troca só esta altura e vê quanto a história piora até algumas notas depois. */
  private doubt(chain: Path[], k: number): Pick<ReadNote, "sure" | "others"> {
    const at = chain[k]!;
    const costWith = (midi: number): number => {
      const before = chain[k - 1];
      let path = before ? this.advance({ ...before, cost: 0 }, at.source, at.position - before.position, midi) : this.begin(at.source, at.position, midi);
      for (let j = k + 1; j < Math.min(chain.length, k + 1 + DOUBT_HORIZON); j++) path = this.advance(path, chain[j]!.source, chain[j]!.position - chain[j - 1]!.position, chain[j]!.midi);
      return path.cost;
    };
    const base = costWith(at.midi);
    const others = [-2, -1, 1, 2].map((d) => ({ midi: at.midi + d, chance: Math.exp((base - costWith(at.midi + d)) / this.t.doubt) }));
    return {
      sure: 1 / (1 + others.reduce((sum, o) => sum + o.chance, 0)),
      others: others.sort((a, b) => b.chance - a.chance).filter((o) => o.chance > 0.05).map((o) => o.midi),
    };
  }

  /** Reta que melhor liga os lugares das notas aos instantes em que foram cantadas. */
  private sungBpm(chain: Path[]): number {
    const n = chain.length, x = chain.map((p) => p.position), y = chain.map((p) => this.notes[p.source]!.startSec);
    if (x[n - 1]! - x[0]! < STEPS_PER_BAR / 2) return this.options.bpm;
    const mx = x.reduce((a, b) => a + b) / n, my = y.reduce((a, b) => a + b) / n;
    const slope = x.reduce((sum, v, i) => sum + (v - mx) * (y[i]! - my), 0) / x.reduce((sum, v) => sum + (v - mx) ** 2, 0);
    return 60 / (slope * 4);
  }
}
const DOUBT_HORIZON = 6;

/** Duas versões são diferentes quando dá para ouvir: outra nota, outro lugar ou uma nota a mais. */
function differences(a: Path, b: Path): number {
  const placed = new Map<number, Path>();
  for (let p: Path | null = a; p; p = p.previous) placed.set(p.source, p);
  let count = 0;
  for (let p: Path | null = b; p; p = p.previous) {
    const other = placed.get(p.source);
    placed.delete(p.source);
    // Uma nota fora do lugar empurra as seguintes. Conta uma vez só: vale a distância até a nota anterior.
    if (!other || other.midi - (other.previous?.midi ?? 0) !== p.midi - (p.previous?.midi ?? 0) || other.position - (other.previous?.position ?? 0) !== p.position - (p.previous?.position ?? 0)) count++;
  }
  return count + placed.size;
}

/** Até `maxReadings` leituras, da mais para a menos provável. */
export function understandMelody(notes: readonly DetectedNote[], options: ReadingOptions, maxReadings = 3, tuning: Tuning = TUNING): Reading[] {
  if (notes.length === 0) return [];
  const listener = new Listener(notes, options, tuning), chosen: Path[] = [];
  for (const path of listener.explain()) {
    if (chosen.length >= maxReadings) break;
    if (chosen.every((other) => differences(other, path) >= 2)) chosen.push(path);
  }
  return chosen.map((path) => listener.read(path));
}
