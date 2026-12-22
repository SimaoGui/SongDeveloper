import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Brain } from "@songdev/server";
import { REAL_SAMPLES, ROOT, SYNTHETIC_MARKER, SYNTHETIC_SAMPLES, isMain, loadEnv, runCli } from "./env.ts";
import { evaluateBeats, evaluateMelodies, readSample, samplesOf } from "./recordings.ts";
import { goals, renderReport, verdictText, type ReportInput } from "./report.ts";
import { ESTIMATE, estimateUsd, runRequests } from "./requests.ts";

const USAGE = `Uso: npx tsx tools/phase0/src/evaluate.ts [opções]
  --only melodia|batida|pedido  roda só uma das provas
  --text                        manda os pedidos por texto, sem usar as gravações
  --samples pasta               onde estão os WAV (padrão: data/samples)
  --out arquivo                 onde salvar o relatório (padrão: data/fase0-relatorio.md)
  --pausa segundos              espera entre um pedido e outro (padrão: 7)
  --sintetico                   usa o áudio de synth.ts e marca o relatório como sintético
  --sem-chave                   avalia o modo sem chave no lugar do Helium, só para testar o caminho`;

const KINDS = ["melodia", "batida", "pedido"] as const;
type Kind = (typeof KINDS)[number];

export interface EvaluateOptions { only: Kind | null; text: boolean; offline: boolean; synthetic: boolean; samples: string; out: string; pauseMs: number }

export function readOptions(argv: string[]): EvaluateOptions | null {
  const { values } = parseArgs({
    args: argv,
    options: {
      only: { type: "string" }, text: { type: "boolean" }, samples: { type: "string" }, out: { type: "string" }, pausa: { type: "string" },
      sintetico: { type: "boolean" }, "sem-chave": { type: "boolean" }, ajuda: { type: "boolean" },
    },
  });
  if (values.ajuda) return null;
  const only = values.only as Kind | undefined;
  if (only !== undefined && !KINDS.includes(only)) throw new Error(`--only aceita ${KINDS.join(", ")}`);
  const pause = Number(values.pausa ?? 7);
  if (!Number.isFinite(pause) || pause < 0) throw new Error("--pausa precisa ser um número de segundos");
  const samples = resolve(values.samples ?? (values.sintetico ? SYNTHETIC_SAMPLES : REAL_SAMPLES));
  // A marca na pasta vale mesmo sem --sintetico: esquecer a opção não pode gerar um relatório que parece de verdade.
  const synthetic = values.sintetico === true || existsSync(join(samples, SYNTHETIC_MARKER));
  return {
    only: only ?? null, text: values.text ?? false, offline: values["sem-chave"] ?? false, synthetic, samples, pauseMs: pause * 1000,
    out: resolve(values.out ?? join(ROOT, synthetic ? "data/fase0-relatorio-sintetico.md" : "data/fase0-relatorio.md")),
  };
}

const shortPath = (from: string, to: string): string => {
  const path = relative(from, to);
  return path === "" || path.startsWith("..") ? to : path;
};

/** Só carrega o servidor quando há pedidos a avaliar: melodias e batidas não dependem dele. */
async function loadBrain(offline: boolean): Promise<Brain> {
  const server = (await import("@songdev/server")) as { createBrain?: (env: NodeJS.ProcessEnv) => Brain | Promise<Brain> };
  if (!server.createBrain) throw new Error("@songdev/server ainda não exporta createBrain");
  const env = { ...process.env };
  if (offline) delete env.GEMINI_API_KEY;
  const brain = await server.createBrain(env);
  const wanted = offline ? "offline" : "helium";
  if (brain.kind !== wanted) throw new Error(`esperava avaliar "${wanted}", mas o servidor devolveu "${brain.kind}"`);
  return brain;
}

async function evaluateRequests(options: EvaluateOptions, log: (line: string) => void): Promise<NonNullable<ReportInput["requests"]>> {
  if (!options.offline && !process.env.GEMINI_API_KEY) {
    return { skipped: "Falta GEMINI_API_KEY no arquivo .env. Sem a chave não há Helium para avaliar." };
  }
  if (options.offline && !options.text) return { skipped: "O modo sem chave não entende áudio. Use --sem-chave junto com --text." };
  const samples = samplesOf("pedido");
  const readAudio = options.text ? undefined : (id: string) => readSample(options.samples, id);
  const ready = readAudio ? samples.filter((s) => readAudio(s.id)).length : samples.length;
  if (ready === 0) log("Nenhum pedido gravado. Para avaliar sem gravações, use --text.");
  else if (!options.offline) {
    const usd = estimateUsd(ready).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    log(
      `Vou fazer ${ready} ${ready === 1 ? "chamada" : "chamadas"} ao Helium, com ${options.pauseMs / 1000} s entre elas. Custo estimado: US$ ${usd} no plano pago, com ` +
      `${ESTIMATE.inputTokens.toLocaleString("pt-BR")} tokens de entrada e ${ESTIMATE.outputTokens} de saída por pedido. Na camada gratuita não há cobrança.`,
    );
  }
  const brain = await loadBrain(options.offline);
  const results = await runRequests({ brain, samples, readAudio, pauseMs: options.offline ? 0 : options.pauseMs, log });
  return { results, mode: options.text ? "texto" : "áudio", brain: options.offline ? "modo sem chave" : brain.model ?? "Gemini Helium", offline: options.offline };
}

export async function evaluate(options: EvaluateOptions, log: (line: string) => void): Promise<ReportInput> {
  const wants = (kind: Kind): boolean => options.only === null || options.only === kind;
  return {
    date: new Date(), source: shortPath(ROOT, options.samples), synthetic: options.synthetic,
    ...(wants("melodia") ? { melodies: evaluateMelodies(options.samples) } : {}),
    ...(wants("batida") ? { beats: evaluateBeats(options.samples) } : {}),
    ...(wants("pedido") ? { requests: await evaluateRequests(options, log) } : {}),
  };
}

async function main(): Promise<number> {
  const options = readOptions(process.argv.slice(2));
  if (!options) { console.log(USAGE); return 0; }
  loadEnv();
  const input = await evaluate(options, console.log);
  mkdirSync(dirname(options.out), { recursive: true });
  writeFileSync(options.out, renderReport(input));

  console.log(options.synthetic ? "\nFase 0, com áudio SINTÉTICO:" : "\nFase 0:");
  for (const g of goals(input)) {
    const result = g.total > 0 ? `${Math.round((g.correct / g.total) * 1000) / 10}%`.replace(".", ",") : "–";
    console.log(`  ${g.label}: ${result} (meta ${g.target * 100}%), ${verdictText(g)}. ${g.note}.`);
  }
  if (input.requests && "skipped" in input.requests) console.log(`  Pedidos: não avaliados. ${input.requests.skipped}`);
  if (goals(input).every((g) => g.verdict === "sem gravações")) console.log(`Nenhuma gravação avaliada em ${input.source}. Grave o roteiro na página de gravações do app.`);
  console.log(`Relatório: ${shortPath(process.cwd(), options.out)}`);
  return 0;
}

if (isMain(import.meta.url)) await runCli(main);
