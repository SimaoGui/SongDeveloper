import { DRUMS, midiToPitch, pitchToMidi, type DrumId } from "@songdev/core";
import type { MelodyResult, BeatResult, BeatsReport } from "./recordings.ts";
import { callsOf, type ExpectedCall } from "./manifest.ts";
import type { RequestResult } from "./requests.ts";
import { DRIFT_LIMIT, FREE_FIELDS, HIT_TOLERANCE_SEC, NOTE_TOLERANCE, TARGETS, confusionMatrix, judge, percentile, type Verdict } from "./score.ts";

/** Monta o relatório em Markdown. Não lê arquivos nem chama nada. */
export interface ReportInput {
  date: Date;
  source: string;
  synthetic: boolean;
  /** Ausente = essa prova não foi pedida nesta execução. */
  melodies?: MelodyResult[];
  beats?: BeatsReport;
  requests?: { results: RequestResult[]; mode: "áudio" | "texto"; brain: string; offline: boolean } | { skipped: string };
}
export interface Goal { label: string; target: number; correct: number; total: number; pending: number; verdict: Verdict; note: string; /** Por que este resultado não vale para a meta, ou vale só em parte. */ caveat: string | null }

const WORST = 5;
const num = (v: number, digits = 0): string => v.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const pct = (v: number): string => `${num(v * 100)}%`;
const maybe = (v: number | null, format: (v: number) => string): string => (v === null ? "–" : format(v));
const signed = (v: number, digits: number): string => (Math.abs(v) < 0.5 / 10 ** digits ? num(0, digits) : `${v > 0 ? "+" : ""}${num(v, digits)}`);
const cell = (text: string): string => text.replace(/\s+/g, " ").replaceAll("|", "\\|");
const table = (header: string[], rows: string[][]): string[] =>
  [`| ${header.join(" | ")} |`, `|${header.map(() => " --- |").join("")}`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)];
const shorten = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export const DRUM_LABELS: Record<DrumId, string> = {
  kick: "bumbo", snare: "caixa", hihat_closed: "chimbal fechado", hihat_open: "chimbal aberto", clap: "palma", tom: "tom",
};

type Recorded<T extends { result: unknown }> = T & { result: NonNullable<T["result"]> };
const recorded = <T extends { result: unknown }>(items: T[]): Recorded<T>[] => items.filter((i): i is Recorded<T> => i.result !== null);
/** Com calibração quando ela existe: é assim que o app usa o detector. */
const chosen = (r: Recorded<BeatResult>["result"]) => r.calibrated ?? r.plain;

function goal(label: string, target: number, scores: { correct: number; expected: number; extra: number }[], pending: number, note: string, caveat: string | null = null): Goal {
  const correct = scores.reduce((sum, s) => sum + s.correct, 0);
  const total = scores.reduce((sum, s) => sum + s.expected + s.extra, 0);
  return { label, target, correct, total, pending, verdict: judge(correct, total, pending, target), note, caveat };
}

/**
 * Oitavas entre o roteiro e a voz quando todas as melodias dão a mesma, ou 0. Descontar a transposição esconde
 * um detector que erra sempre a oitava, e os números não separam isso de alguém que canta nessa região.
 */
function sharedOctave(melodies: MelodyResult[]): number {
  const octaves = recorded(melodies).flatMap(({ result: { score } }) => (score.transposition === null ? [] : [Math.round(score.transposition / 12)]));
  return octaves.length > 1 && octaves.every((o) => o === octaves[0]) ? octaves[0]! : 0;
}

export function goals(input: ReportInput): Goal[] {
  const out: Goal[] = [];
  const synthetic = input.synthetic ? "sintético, não vale como prova" : null;
  if (input.melodies) {
    const done = recorded(input.melodies);
    const pending = input.melodies.filter((m) => !m.result).reduce((sum, m) => sum + m.sample.notes.length, 0);
    const caveat = synthetic ?? (sharedOctave(input.melodies) !== 0 ? "confira a oitava" : null);
    out.push(goal("Notas cantadas", TARGETS.melodia, done.map((m) => m.result.score), pending, `${done.length} de ${input.melodies.length} gravações`, caveat));
  }
  if (input.beats) {
    const { results, calibrated } = input.beats;
    const done = recorded(results);
    const pending = results.filter((b) => !b.result).reduce((sum, b) => sum + b.sample.hits.length, 0);
    const profile = calibrated.length > 0 ? "com calibração" : "sem calibração";
    out.push(goal("Batidas com a boca", TARGETS.batida, done.map((b) => chosen(b.result).score), pending, `${done.length} de ${results.length} gravações, ${profile}`, synthetic));
  }
  if (input.requests && "results" in input.requests) {
    const { results, mode, offline } = input.requests;
    const done = results.filter((r) => r.status === "avaliado");
    const caveat = offline ? "modo sem chave, NÃO é o Helium" : mode === "texto" ? "só por texto, falta a voz" : synthetic;
    out.push(goal("Pedidos", TARGETS.pedido, done.map((r) => ({ correct: r.score.ok ? 1 : 0, expected: 1, extra: 0 })), results.length - done.length, `${done.length} de ${results.length} avaliados, por ${mode}`, caveat));
  }
  return out;
}

export const verdictText = (g: Goal): string => (g.caveat && g.verdict !== "sem gravações" ? `${g.verdict} (${g.caveat})` : g.verdict);

const goalTable = (input: ReportInput): string[] => table(
  ["Prova", "Meta", "Resultado", "Situação", "Base"],
  [
    ...goals(input).map((g) => [
      g.label, pct(g.target), g.total > 0 ? `${num((g.correct / g.total) * 100, 1)}% (${g.correct} de ${g.total})` : "–", `**${verdictText(g)}**`, g.note,
    ]),
    ...(input.requests && "skipped" in input.requests ? [["Pedidos", pct(TARGETS.pedido), "–", "**não avaliado**", input.requests.skipped]] : []),
  ],
);

function octaveWarning(melodies: MelodyResult[]): string[] {
  const octaves = sharedOctave(melodies);
  if (octaves === 0) return [];
  const distance = `cerca de ${Math.abs(octaves) === 1 ? "uma oitava" : `${Math.abs(octaves)} oitavas`} ${octaves > 0 ? "acima" : "abaixo"}`;
  return [
    `**Confira à mão: todas as melodias com a mesma oitava de diferença.** O detector ouviu ${distance} do roteiro em todas elas. ` +
    `Isso é normal se a pessoa canta nessa região, mas um detector que erra sempre a oitava daria o mesmo resultado. Para conferir, ache num piano a nota que abre uma das gravações: ela deve estar ${distance} da primeira nota do roteiro.`, "",
  ];
}

function melodySection(melodies: MelodyResult[]): string[] {
  return [
    "## Melodias", "", ...octaveWarning(melodies),
    ...table(
      ["Gravação", "Acerto", "Certas", "Altura errada", "Faltaram", "A mais", "F", "Só altura", "Transposição", "Deslize", "Começo", "Erro de tempo", "Erro de duração", "Detector"],
      melodies.map(({ sample, result }) => {
        const name = `${sample.id}: ${sample.title}`;
        if (!result) return [name, "sem gravação", ...Array<string>(12).fill("–")];
        const s = result.score;
        return [
          name, pct(s.accuracy), `${s.correct} de ${s.expected}`, num(s.wrong), num(s.missing), num(s.extra), pct(s.fMeasure), pct(s.pitchOnly),
          maybe(s.transposition, (v) => `${signed(v, 1)} st`), maybe(s.drift, (v) => `${signed(v, 1)} st`), maybe(s.offsetSec, (v) => `${num(v, 2)} s`),
          maybe(s.timingMs, (v) => `${num(v)} ms`), maybe(s.lengthMs, (v) => `${num(v)} ms`), `${num(result.detectMs)} ms`,
        ];
      }),
    ), "",
    "- “Só altura” ignora o tempo. Se ele fica bem acima do acerto, o problema está no ritmo, não na altura.",
    "- “Transposição” é a distância média entre o roteiro e a voz, em semitons (st). “Deslize” é quanto a afinação subiu ou desceu, aos poucos, da primeira à última nota. Os dois são da voz e não contam como erro.",
    "- “Erro de duração” é a mediana das notas certas. Só informa: a meta não olha a duração.", "",
  ];
}

function confusionSection(results: BeatResult[]): string[] {
  const matrix = confusionMatrix(recorded(results).map((r) => ({ sample: r.sample, ...chosen(r.result) })));
  if (matrix.size === 0) return [];
  const heard = DRUMS.filter((d) => [...matrix.values()].some((cells) => cells.has(d)) || matrix.has(d));
  const columns = [...heard, "não ouviu"] as const;
  const rows = [...DRUMS.filter((d) => matrix.has(d)), ...(matrix.has("a mais") ? ["a mais" as const] : [])];
  return [
    "### O que foi pedido e o que o detector ouviu", "",
    ...table(
      ["Pedido", ...columns.map((c) => (c === "não ouviu" ? c : DRUM_LABELS[c]))],
      rows.map((row) => [row === "a mais" ? row : DRUM_LABELS[row], ...columns.map((c) => num(matrix.get(row)?.get(c) ?? 0))]),
    ), "",
  ];
}

function beatSection({ results, calibrated, notCalibrated, calibrationError }: BeatsReport): string[] {
  const done = recorded(results);
  const overall = (pick: (r: Recorded<BeatResult>["result"]) => { score: { correct: number; expected: number; extra: number } } | null) => {
    const g = goal("", 0, done.flatMap((r) => pick(r.result)?.score ?? []), 0, "");
    return g.total > 0 ? pct(g.correct / g.total) : "–";
  };
  return [
    "## Batidas com a boca", "",
    ...(calibrationError !== undefined ? [`As gravações de calibração não serviram: ${calibrationError}`, ""] : []),
    ...(calibrated.length === 0 ? ["Sem calibração: os números são do detector sem conhecer a voz da pessoa.", ""] : []),
    ...(calibrated.length > 0 && notCalibrated.length > 0 ? [`Calibração incompleta. Falta gravar: ${notCalibrated.join(", ")}.`, ""] : []),
    ...table(
      ["Gravação", "Com calibração", "Sem calibração", "Certas", "Som trocado", "Faltaram", "A mais", "Som certo entre as ouvidas", "Começo", "Erro de tempo", "Detector"],
      [
        ...results.map(({ sample, result }) => {
          const name = `${sample.id}: ${sample.title}`;
          if (!result) return [name, "sem gravação", ...Array<string>(9).fill("–")];
          const s = chosen(result).score;
          return [
            name, result.calibrated ? pct(result.calibrated.score.accuracy) : "–", pct(result.plain.score.accuracy), `${s.correct} de ${s.expected}`,
            num(s.wrong), num(s.missing), num(s.extra), maybe(s.classAccuracy, pct), maybe(s.offsetSec, (v) => `${num(v, 2)} s`), maybe(s.timingMs, (v) => `${num(v)} ms`), `${num(result.detectMs)} ms`,
          ];
        }),
        ...(done.length > 0 ? [["**Total**", overall((r) => r.calibrated), overall((r) => r.plain), ...Array<string>(8).fill("")]] : []),
      ],
    ), "",
    ...confusionSection(results),
  ];
}

const describeCalls = (r: Extract<RequestResult, { status: "avaliado" }>): string =>
  r.decision.calls.length > 0
    ? r.decision.calls.map((c) => `${c.tool}(${shorten(JSON.stringify(c.args) ?? "", 160)})`).join(" + ")
    : `só texto: “${shorten(r.decision.text ?? "", 160)}”`;
/** Só o que conta na comparação: sem os campos livres e com as faixas por extenso. */
function describeExpected({ tool, args = {} }: ExpectedCall): string {
  const fields = Object.entries(args).flatMap(([key, value]) => {
    if (FREE_FIELDS.has(key) || `${key}~` in args) return [];
    if (!key.endsWith("~")) return [`${key}: ${JSON.stringify(value)}`];
    const [min, max] = value as [number, number];
    return [`${key.slice(0, -1)}: de ${num(min, 1)} a ${num(max, 1)}`];
  });
  return `${tool}(${fields.join(", ")})`;
}
const describeAccepted = (r: RequestResult): string => shorten(r.sample.accept.map((a) => callsOf(a).map(describeExpected).join(" + ")).join(" ou "), 400);

function requestSection(requests: NonNullable<ReportInput["requests"]>): string[] {
  if ("skipped" in requests) return ["## Pedidos", "", `Não avaliados: ${requests.skipped}`, ""];
  const done = requests.results.filter((r) => r.status === "avaliado");
  const double = done.filter((r) => r.sample.accept.some((a) => callsOf(a).length > 1));
  const latencies = done.map((r) => r.latencyMs);
  const usage = done.flatMap((r) => r.decision.usage ?? []);
  const sum = (pick: (u: (typeof usage)[number]) => number): number => usage.reduce((total, u) => total + pick(u), 0);
  const usd = sum((u) => u.usd);
  return [
    "## Pedidos", "",
    ...(requests.offline ? ["**Estes números são do modo sem chave, que só entende comandos simples. Eles não medem o Gemini Helium.**", ""] : []),
    ...(requests.mode === "texto" ? ["**Os pedidos foram enviados como texto. Falta medir com a voz gravada.**", ""] : []),
    `- Quem respondeu: ${requests.brain}`,
    ...(double.length > 0 ? [`- Pedidos com duas ações na mesma frase: ${double.filter((r) => r.score.ok).length} de ${double.length} certos`] : []),
    `- Tempo de resposta: p50 de ${maybe(percentile(latencies, 50), (v) => `${num(v)} ms`)} e p95 de ${maybe(percentile(latencies, 95), (v) => `${num(v)} ms`)}`,
    usage.length > 0
      ? `- Tokens: ${num(sum((u) => u.inputTokens))} de entrada e ${num(sum((u) => u.outputTokens))} de saída. Custo: US$ ${num(usd, 4)}, ou US$ ${num(usd / usage.length, 4)} por pedido. Na camada gratuita não há cobrança.`
      : "- Tokens e custo: não informados.",
    "",
    ...table(
      ["Pedido", "Frase", "Resultado", "Chamou", "Tempo"],
      requests.results.map((r) => {
        if (r.status !== "avaliado") return [r.sample.id, r.sample.phrase, r.status === "erro" ? `erro: ${shorten(r.error, 120)}` : r.status, "–", "–"];
        return [r.sample.id, r.sample.phrase, r.score.ok ? "certo" : `**errado**: ${r.score.reason}`, r.decision.calls.map((c) => c.tool).join(" + ") || "–", `${num(r.latencyMs)} ms`];
      }),
    ), "",
  ];
}

/** Alturas ouvidas já sem a transposição e o deslize, para comparar direto com o roteiro. */
function worstMelody({ sample, result }: Recorded<MelodyResult>): string[] {
  const { score } = result;
  const notes = [...result.heard].sort((a, b) => a.startSec - b.startSec);
  const byExpected = new Map(score.pairs.map((p) => [p.expected, p]));
  const used = new Set(score.pairs.map((p) => p.detected));
  const extras = notes.flatMap((n, i) => (used.has(i) ? [] : [`${midiToPitch(n.midi - (score.transposition ?? 0))} em ${num(n.startSec, 2)} s`]));
  const heard = sample.notes.map((n, i) => {
    const p = byExpected.get(i);
    if (!p) return "faltou";
    const name = midiToPitch(pitchToMidi(n.pitch)! + p.cents / 100);
    return p.correct ? name : `${name} (${signed(p.cents, 0)} cents)`;
  });
  return [
    `- **${sample.id}: ${sample.title}**, ${pct(score.accuracy)}`,
    `  - Pedido: ${sample.notes.map((n) => midiToPitch(pitchToMidi(n.pitch)!)).join(", ")}`,
    `  - Ouvido: ${heard.join(", ")}`,
    ...(extras.length > 0 ? [`  - A mais: ${extras.join(", ")}`] : []),
  ];
}

function worstBeat({ sample, result }: Recorded<BeatResult>): string[] {
  const { heard, score } = chosen(result);
  const hits = [...heard].sort((a, b) => a.startSec - b.startSec);
  const byExpected = new Map(score.pairs.map((p) => [p.expected, p.detected]));
  const used = new Set(score.pairs.map((p) => p.detected));
  const extras = hits.flatMap((h, i) => (used.has(i) ? [] : [`${DRUM_LABELS[h.drum]} em ${num(h.startSec, 2)} s`]));
  return [
    `- **${sample.id}: ${sample.title}**, ${pct(score.accuracy)}`,
    `  - Pedido: ${sample.hits.map((h) => DRUM_LABELS[h.drum]).join(", ")}`,
    `  - Ouvido: ${sample.hits.map((_, i) => { const at = byExpected.get(i); return at === undefined ? "faltou" : DRUM_LABELS[hits[at]!.drum]; }).join(", ")}`,
    ...(extras.length > 0 ? [`  - A mais: ${extras.join(", ")}`] : []),
  ];
}

function worstSection(input: ReportInput): string[] {
  const worst = <T>(items: T[], accuracy: (item: T) => number): T[] =>
    items.filter((i) => accuracy(i) < 1).sort((a, b) => accuracy(a) - accuracy(b)).slice(0, WORST);
  const melodies = worst(recorded(input.melodies ?? []), (m) => m.result.score.accuracy).flatMap(worstMelody);
  const beats = worst(recorded(input.beats?.results ?? []), (b) => chosen(b.result).score.accuracy).flatMap(worstBeat);
  const requests = (input.requests && "results" in input.requests ? input.requests.results : []).flatMap((r) =>
    r.status === "avaliado" && !r.score.ok
      ? [`- **${r.sample.id}: “${r.sample.phrase}”**, ${r.score.reason}`, `  - Esperado: \`${describeAccepted(r)}\``, `  - Veio: \`${describeCalls(r)}\``]
      : []);
  const block = (title: string, lines: string[]) => (lines.length > 0 ? [`### ${title}`, "", ...lines, ""] : []);
  const blocks = [...block("Melodias", melodies), ...block("Batidas", beats), ...block("Pedidos errados", requests)];
  return blocks.length > 0 ? ["## Piores casos", "", ...blocks] : [];
}

function missingSection(input: ReportInput): string[] {
  const missing = [
    ...(input.beats?.notCalibrated ?? []),
    ...(input.melodies ?? []).filter((m) => !m.result).map((m) => m.sample.id),
    ...(input.beats?.results ?? []).filter((b) => !b.result).map((b) => b.sample.id),
    ...(input.requests && "results" in input.requests ? input.requests.results : []).filter((r) => r.status === "sem gravação").map((r) => r.sample.id),
  ];
  return missing.length > 0 ? ["## Falta gravar", "", missing.join(", "), ""] : [];
}

const METHOD = [
  "## Como a conta é feita", "",
  "- **Acerto** é o número de eventos certos dividido pelos pedidos mais os que o detector inventou. Cada erro pesa uma vez. A coluna F mostra a medida F, usada em pesquisa, que é um pouco mais branda.",
  `- **Nota certa:** até ${NOTE_TOLERANCE.cents} cents e ${NOTE_TOLERANCE.sec * 1000} ms de diferença, na ordem do roteiro. Antes, desconto uma única transposição e um único atraso por gravação: cada pessoa canta na sua região e começa quando quer. Também desconto um deslize constante da afinação, de até ${num(DRIFT_LIMIT.perNote * 100)} cents por nota e ${num(DRIFT_LIMIT.total)} semitons na melodia, para a meta medir o detector e não quem canta.`,
  `- **Batida certa:** até ${HIT_TOLERANCE_SEC * 1000} ms de diferença e o mesmo som, depois de descontar um único atraso por gravação.`,
  "- **Pedido certo:** a primeira resposta traz todas as chamadas de uma das alternativas aceitas, em qualquer ordem e sem mudar mais nada no som, nem por outra chamada nem por um campo a mais, e a música aceita o comando.",
  "- **Situação:** só “passou” se a meta estiver garantida mesmo que tudo o que falta gravar saia errado. “Incompleto” quer dizer que o que falta ainda pode mudar o resultado.", "",
];

export function renderReport(input: ReportInput): string {
  const when = input.date.toLocaleString("pt-BR", { dateStyle: "long", timeStyle: "short" });
  return [
    `# Relatório da Fase 0${input.synthetic ? " (SINTÉTICO)" : ""}`, "",
    `${when}, com os arquivos de \`${input.source}\`.`, "",
    ...(input.synthetic ? ["> **Áudio gerado por computador.** Este relatório mostra que o caminho funciona do começo ao fim. Ele não diz se o detector acerta uma voz de verdade.", ""] : []),
    "## Metas", "", ...goalTable(input), "",
    ...(input.melodies ? melodySection(input.melodies) : []),
    ...(input.beats ? beatSection(input.beats) : []),
    ...(input.requests ? requestSection(input.requests) : []),
    ...worstSection(input), ...missingSection(input), ...METHOD,
  ].join("\n");
}
