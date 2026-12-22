import {
  applyCommand, BPM_RANGE, commit, isSongCommand, parseCommand, redo, undo,
  type ActionResult, type ApplyResult, type Capture, type Command, type ParsedCommand,
  type SongHistory, type TurnRequest, type TurnResponse,
} from "@songdev/core";
import type { Brain, BrainDecision, BrainInput, ToolCall } from "./brain.ts";
import { describeError, RequestError, type Log } from "./errors.ts";
import { partIdFor } from "./ids.ts";
import type { SongStore } from "./store.ts";

export interface TurnDeps { brain: Brain; store: SongStore; log?: Log }

const FALLBACK_QUESTION = "Não entendi. O que você quer mudar na música?";
const UNDONE = "Desfiz a última mudança.";
const TRANSPORT_MESSAGES = { play: "Tocando.", pause: "Pausei.", restart: "Voltei para o começo." } as const;

/** Uma chamada da IA. O id da parte nova fica guardado para não mudar entre o ensaio e a aplicação. */
interface Step { call: ToolCall; parsed: ParsedCommand; newId?: string }
interface StepResult { step: Step; action: ActionResult; /** Motivo técnico da recusa, para a IA corrigir. */ error?: string }
interface Outcome {
  history: SongHistory;
  results: StepResult[];
  transport?: TurnResponse["transport"];
  question?: string;
  needsCapture?: boolean;
}

const prepare = (calls: readonly ToolCall[]): Step[] => calls.map((call) => ({ call, parsed: parseCommand(call.tool, call.args) }));
const keyOf = (step: Step): string => JSON.stringify([step.call.tool, step.call.args]);

/**
 * Executa as chamadas em ordem sobre um histórico e devolve o resultado, sem guardar nada.
 * As mudanças ficam juntas e viram uma única versão no fim.
 */
function perform(start: SongHistory, steps: readonly Step[], capture: Capture | undefined, reservedIds: Set<string>): Outcome {
  let history = start;
  let song = start.present;
  const outcome: Outcome = { history, results: [] };

  const run = (step: Step, command: Command): ApplyResult => {
    if (isSongCommand(command)) {
      const newId = () => {
        const kept = step.newId !== undefined && !song.parts.some((p) => p.id === step.newId) ? step.newId : undefined;
        step.newId = kept ?? partIdFor(command.tool === "add_part" ? command.args.name : "", song, reservedIds);
        reservedIds.add(step.newId);
        return step.newId;
      };
      return applyCommand(song, command, { capture, newId });
    }
    if (command.tool === "transport") {
      outcome.transport = command.args.action;
      return { ok: true, song, message: TRANSPORT_MESSAGES[command.args.action] };
    }
    if (command.tool === "ask_user") {
      outcome.question ??= command.args.question;
      if (command.args.needs_capture) outcome.needsCapture = true;
      return { ok: true, song, message: command.args.question };
    }
    const undoing = command.args.action === "undo";
    const moved = (undoing ? undo : redo)(commit(history, song));
    if (!moved) return { ok: false, error: undoing ? "não há nada para desfazer" : "não há nada para refazer" };
    history = moved;
    return { ok: true, song: moved.present, message: undoing ? UNDONE : "Refiz a mudança." };
  };

  for (const step of steps) {
    const { tool, args } = step.call;
    if (!step.parsed.ok) {
      outcome.results.push({ step, error: step.parsed.error, action: { tool, args, ok: false, message: explainInvalid(step.parsed.error) } });
      continue;
    }
    const result = run(step, step.parsed.command);
    if (result.ok) {
      song = result.song;
      outcome.results.push({ step, action: { tool, args, ok: true, message: result.message } });
    } else {
      outcome.results.push({ step, error: result.error, action: { tool, args, ok: false, message: result.error } });
    }
  }
  outcome.history = commit(history, song);
  return outcome;
}

/** O detalhe da validação vem em inglês e só interessa à IA. */
function explainInvalid(error: string): string {
  if (error.startsWith("bpm:")) return `o andamento precisa ficar entre ${BPM_RANGE.min} e ${BPM_RANGE.max} BPM`;
  return error.startsWith("função desconhecida") ? "essa função ainda não existe aqui" : "um dos valores do pedido não vale aqui";
}

/** Um pedido da pessoa, do começo ao fim. */
export async function runTurn({ brain, store, log = console.error }: TurnDeps, request: TurnRequest): Promise<TurnResponse> {
  const started = performance.now();
  const { text, audio, capture, context } = request;
  const input: BrainInput = { song: store.song, context, text, audio, capture };
  const reservedIds = store.reservedIds;
  const steps: Step[] = [];
  try {
    const first = await brain.decide(input);
    // Texto junto de funções pode prometer algo que foi recusado; só vale quando veio sozinho.
    let answer = first.calls.length === 0 ? first.text : undefined;
    let usage = first.usage;
    steps.push(...prepare(first.calls));

    // Ensaio: mostra o que seria recusado, sem mexer na música.
    const trial = perform(store.history, steps, capture, reservedIds);
    // Pedir de novo não cria algo para desfazer, então history fica de fora.
    const refused = trial.results.filter((r) => !r.action.ok && r.action.tool !== "history");
    if (refused.length > 0) {
      const second = await retry(brain, {
        ...input,
        song: trial.history.present,
        retry: { calls: refused.map((r) => r.step.call), errors: refused.map((r) => r.error!) },
      }, log);
      usage = addUsage(usage, second?.usage);
      if (second?.calls.length === 0) answer = second.text;
      else if (second) {
        const kept = trial.results.filter((r) => r.action.ok).map((r) => r.step);
        const done = new Set(kept.map(keyOf));
        steps.splice(0, steps.length, ...kept, ...prepare(second.calls).filter((s) => !done.has(keyOf(s))));
      }
    }

    // A IA decidiu olhando uma cópia; as mudanças entram na música como ela está agora.
    const { result, view } = await store.update((history) => {
      const outcome = perform(history, steps, capture, reservedIds);
      return { history: outcome.history, result: outcome };
    });
    const question = result.question ?? (steps.length === 0 && !answer ? FALLBACK_QUESTION : undefined);
    return {
      ...view,
      actions: result.results.map((r) => r.action),
      transport: result.transport,
      question,
      needsCapture: result.needsCapture,
      say: summarize(result, question, answer),
      brain: brain.kind,
      latencyMs: Math.round(performance.now() - started),
      usage,
    };
  } finally {
    for (const { newId } of steps) if (newId !== undefined) reservedIds.delete(newId);
  }
}

/** Se a segunda tentativa falhar, vale o que deu certo na primeira. */
async function retry(brain: Brain, input: BrainInput, log: Log): Promise<BrainDecision | null> {
  try {
    return await brain.decide(input);
  } catch (error) {
    log(`A segunda tentativa falhou. ${describeError(error)}`);
    return null;
  }
}

/** Um comando de botão. Se for recusado, vira erro e a música fica como estava. */
export async function runCommand({ brain, store }: TurnDeps, request: ToolCall): Promise<TurnResponse> {
  const started = performance.now();
  const steps = prepare([{ tool: request.tool, args: request.args }]);
  const { result, view } = await store.update((history) => {
    const outcome = perform(history, steps, undefined, store.reservedIds);
    return { history: outcome.history, result: outcome };
  });
  const newId = steps[0]!.newId;
  if (newId !== undefined) store.reservedIds.delete(newId);
  const action = result.results[0]!.action;
  if (!action.ok) throw new RequestError(`${capitalize(action.message)}.`, steps[0]!.parsed.ok ? 422 : 400);
  return {
    ...view,
    actions: [action],
    transport: result.transport,
    question: result.question,
    needsCapture: result.needsCapture,
    say: action.message,
    brain: brain.kind,
    latencyMs: Math.round(performance.now() - started),
  };
}

function addUsage(a: TurnResponse["usage"], b: TurnResponse["usage"]): TurnResponse["usage"] {
  if (!a || !b) return a ?? b;
  return { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens, usd: a.usd + b.usd };
}

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const shorten = (text: string, max = 400): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Frase curta para a tela. */
function summarize(outcome: Outcome, question: string | undefined, answer: string | undefined): string {
  const changes = outcome.results.filter((r) => r.action.tool !== "ask_user");
  const undone = changes.filter((r) => r.action.ok && r.action.message === UNDONE).length;
  const done = changes.filter((r) => r.action.ok && (undone < 2 || r.action.message !== UNDONE)).map((r) => r.action.message);
  if (undone > 1) done.unshift(`Desfiz ${undone} mudanças.`);
  const failed = changes.filter((r) => !r.action.ok).map((r) => r.action.message);
  const parts = done.length > 3 ? [...done.slice(0, 2), `E mais ${done.length - 2} mudanças.`] : done;
  if (parts.length === 0 && question) return question;
  if (parts.length === 0 && answer) return shorten(answer.trim());
  if (failed.length > 0) parts.push(`${done.length > 0 ? "Uma parte não deu certo" : "Não consegui"}: ${failed[0]}.`);
  return shorten(parts.join(" "));
}
