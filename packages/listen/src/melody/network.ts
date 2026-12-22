import { WEIGHTS } from "./weights.ts";

/**
 * Rede pequena que aprendeu, com melodias de músicas pop, o que costuma vir depois do que já soou:
 * quanto tempo até a próxima nota e quantos semitons até ela. Roda no navegador, sem internet.
 */

/** Passos de 1 a 16 semicolcheias; o último vale para os maiores. */
export const STEPS = 17;
/** Intervalos de -13 a +13 semitons; as pontas valem para os maiores. */
export const MAX_INTERVAL = 13;
const INTERVALS = 2 * MAX_INTERVAL + 1;
/** Na primeira nota não há intervalo nem passo. */
export const NO_INTERVAL = INTERVALS, NO_STEP = STEPS;

interface Matrix { rows: number; columns: number; data: Float32Array }

/** Os pesos vêm em um byte cada, com uma escala por matriz. */
function unpack(name: keyof typeof WEIGHTS): Matrix {
  const { shape: [rows, columns], scale, bytes } = WEIGHTS[name];
  const text = atob(bytes);
  return { rows, columns, data: Float32Array.from(text, (c) => ((c.charCodeAt(0) << 24) >> 24) * scale) };
}

/** Cada linha passa a ser uma saída, e o produto vira uma soma só. */
function byOutput({ rows, columns, data }: Matrix): Float32Array {
  const out = new Float32Array(data.length);
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) out[c * rows + r] = data[r * columns + c]!;
  return out;
}

const inputs = unpack("input");
const HIDDEN = unpack("memory").rows;
const GATES = 3 * HIDDEN;
const MIDDLE = unpack("toMiddle").columns;

/** A entrada é sempre uma linha de cada tabela, então o produto por ela já fica pronto. */
function inputTable(name: "intervalIn" | "stepIn" | "placeIn", skip: number): Float32Array {
  const { rows, columns, data } = unpack(name);
  const out = new Float32Array(rows * GATES);
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) for (let j = 0; j < GATES; j++) {
    out[r * GATES + j]! += data[r * columns + c]! * inputs.data[(skip + c) * GATES + j]!;
  }
  return out;
}
const intervalIn = inputTable("intervalIn", 0);
const stepIn = inputTable("stepIn", unpack("intervalIn").columns);
const placeIn = inputTable("placeIn", unpack("intervalIn").columns + unpack("stepIn").columns);
const gateBias = unpack("gateBias").data;
const memory = byOutput(unpack("memory"));
const toStep = byOutput(unpack("toStep")), stepPlace = unpack("stepPlace").data, stepBias = unpack("stepBias").data;
const toMiddle = byOutput(unpack("toMiddle")), middleStep = unpack("middleStep").data, middlePlace = unpack("middlePlace").data, middleBias = unpack("middleBias").data;
const toInterval = byOutput(unpack("toInterval")), intervalBias = unpack("intervalBias").data;

const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

/** Os tamanhos da rede são múltiplos de 4. */
function dot(weights: Float32Array, row: number, x: Float32Array, n: number): number {
  let a = 0, b = 0, c = 0, d = 0;
  for (let i = 0, o = row * n; i < n; i += 4, o += 4) {
    a += weights[o]! * x[i]!; b += weights[o + 1]! * x[i + 1]!; c += weights[o + 2]! * x[i + 2]!; d += weights[o + 3]! * x[i + 3]!;
  }
  return a + b + c + d;
}

const gated = new Float32Array(HIDDEN), input = new Float32Array(GATES);
/** Lembrança depois de ouvir uma nota: como se chegou a ela e onde ela cai no compasso, em semicolcheias. */
export function remember(before: Float32Array | null, interval: number, step: number, place: number): Float32Array {
  for (let j = 0; j < GATES; j++) input[j] = intervalIn[interval * GATES + j]! + stepIn[step * GATES + j]! + placeIn[place * GATES + j]! + gateBias[j]!;
  const after = new Float32Array(HIDDEN);
  if (before) for (let j = 0; j < HIDDEN; j++) gated[j] = sigmoid(input[j]! + dot(memory, j, before, HIDDEN)) * before[j]!;
  for (let j = 0; j < HIDDEN; j++) {
    const keep = sigmoid(input[HIDDEN + j]! + (before ? dot(memory, HIDDEN + j, before, HIDDEN) : 0));
    const fresh = Math.tanh(input[2 * HIDDEN + j]! + (before ? dot(memory, 2 * HIDDEN + j, gated, HIDDEN) : 0));
    after[j] = (before ? keep * before[j]! : 0) + (1 - keep) * fresh;
  }
  return after;
}

/** Troca pontuações por custos: -log da probabilidade de cada opção. */
function toCosts(scores: Float32Array): Float32Array {
  let top = -Infinity, sum = 0;
  for (let i = 0; i < scores.length; i++) top = Math.max(top, scores[i]!);
  for (let i = 0; i < scores.length; i++) sum += Math.exp(scores[i]! - top);
  const total = Math.log(sum) + top;
  for (let i = 0; i < scores.length; i++) scores[i] = total - scores[i]!;
  return scores;
}

/** Custo de cada passo até a próxima nota. */
export function stepCosts(state: Float32Array, place: number): Float32Array {
  const scores = new Float32Array(STEPS);
  for (let j = 0; j < STEPS; j++) scores[j] = stepBias[j]! + stepPlace[place * STEPS + j]! + dot(toStep, j, state, HIDDEN);
  return toCosts(scores);
}

/** Parte da conta dos intervalos que não depende do passo. */
export function middleOf(state: Float32Array): Float32Array {
  const middle = new Float32Array(MIDDLE);
  for (let j = 0; j < MIDDLE; j++) middle[j] = middleBias[j]! + dot(toMiddle, j, state, HIDDEN);
  return middle;
}

const mixed = new Float32Array(MIDDLE);
/** Custo de cada intervalo até a próxima nota, sabendo o passo e o lugar em que ela cai. */
export function intervalCosts(middle: Float32Array, step: number, place: number): Float32Array {
  const scores = new Float32Array(INTERVALS);
  for (let i = 0; i < MIDDLE; i++) mixed[i] = Math.tanh(middle[i]! + middleStep[step * MIDDLE + i]! + middlePlace[place * MIDDLE + i]!);
  for (let j = 0; j < INTERVALS; j++) scores[j] = intervalBias[j]! + dot(toInterval, j, mixed, MIDDLE);
  return toCosts(scores);
}
