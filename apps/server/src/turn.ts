import { isDeepStrictEqual } from "node:util";
import {
  applyCommand, BPM_RANGE, commit, inSections, isSongCommand, parseCommand, redo, undo,
  type ActionResult, type ApplyResult, type Capture, type Command, type ParsedCommand,
  type Song, type SongHistory, type SongView, type TurnRequest, type TurnResponse,
  type CaptureKind, type CommandRequest,
} from "@songdev/core";
import type { Brain, BrainDecision, BrainInput, ToolCall } from "./brain.ts";
import { CancelledError, describeError, RequestError, type Log } from "./errors.ts";
import { partIdFor, slug } from "./ids.ts";
import type { SongStore } from "./store.ts";

export interface TurnDeps { brain: Brain; store: SongStore; log?: Log }

const FALLBACK_QUESTION = "Não entendi. O que você quer mudar na música?";
const UNDONE = "Desfiz a última mudança.";
const TRANSPORT_MESSAGES = { play: "Tocando.", pause: "Pausei.", restart: "Voltei para o começo." } as const;

interface Step {
  call: ToolCall;
  parsed: ParsedCommand;
  /** Id da parte nova, guardado para não mudar entre o ensaio e a aplicação. */
  newId?: string;
  /** Como a IA pode chamar a parte nova. O id de verdade é outro se um pedido simultâneo ficou com o nome. */
  expectedIds?: string[];
  /** A parte citada já estava na música que a IA viu. */
  known?: boolean;
}
interface StepResult { step: Step; action: ActionResult; /** Motivo técnico da recusa, para a IA corrigir. */ error?: string }
interface Outcome {
  history: SongHistory;
  results: StepResult[];
  transport?: TurnResponse["transport"];
  section?: string;
  repeat?: boolean;
  question?: string;
  needsCapture?: CaptureKind;
}

/** `seen` é a música que a IA viu: ela só conhece aqueles ids e os das partes que está criando. */
function prepare(calls: readonly ToolCall[], seen: Song): Step[] {
  const expected = new Set<string>();
  return calls.map((call) => {
    const step: Step = { call, parsed: parseCommand(call.tool, call.args) };
    if (!step.parsed.ok) return step;
    const { tool, args } = step.parsed.command;
    if (tool === "add_part") {
      const id = partIdFor(args.name, seen, expected);
      expected.add(id);
      step.expectedIds = [id];
    } else if ("part_id" in args) step.known = seen.parts.some((p) => p.id === args.part_id);
    return step;
  });
}

/** A segunda resposta às vezes repete o que já deu certo, com os argumentos em outra ordem ou outras notas. */
function isRepeat({ parsed: a }: Step, { parsed: b }: Step): boolean {
  if (!a.ok || !b.ok) return false;
  if (a.command.tool === "add_part" && b.command.tool === "add_part") {
    return slug(a.command.args.name) === slug(b.command.args.name) && a.command.args.instrument === b.command.args.instrument;
  }
  return isDeepStrictEqual(a.command, b.command);
}

const waitsForSinging = ({ parsed }: Step): boolean => parsed.ok && parsed.command.tool === "ask_user" && parsed.command.args.needs_capture !== undefined;

/**
 * Executa as chamadas em ordem sobre um histórico e devolve o resultado, sem guardar nada.
 * As mudanças ficam juntas e viram uma única versão no fim.
 */
function perform(start: SongHistory, steps: readonly Step[], capture: Capture | undefined, reservedIds: Set<string>): Outcome {
  const seen = start.present;
  // Falta o canto. A tela reenvia o pedido inteiro com ele, então o que entrasse agora entraria duas vezes.
  const question = steps.find(waitsForSinging);
  if (question && steps.length > 1) return perform(start, [question], capture, reservedIds);

  let history = start;
  let song = start.present;
  const outcome: Outcome = { history, results: [] };
  /** Do id que a IA espera para o id de verdade das partes criadas neste pedido. */
  const created = new Map<string, string>();

  const run = (step: Step, command: Command): ApplyResult => {
    if (isSongCommand(command)) {
      const newId = () => {
        const kept = step.newId !== undefined && !song.parts.some((p) => p.id === step.newId) ? step.newId : undefined;
        step.newId = kept ?? partIdFor(command.tool === "add_part" ? command.args.name : "", song, reservedIds);
        reservedIds.add(step.newId);
        return step.newId;
      };
      const result = applyCommand(song, command, { capture, newId });
      if (result.ok && step.newId !== undefined) for (const id of step.expectedIds ?? []) created.set(id, step.newId);
      return result;
    }
    if (command.tool === "transport") {
      const { action, section_id: section, repeat } = command.args;
      if (section !== undefined && !song.sections?.some((s) => s.id === section)) return { ok: false, error: song.sections ? `não achei a seção "${section}"` : "a música ainda não tem seções" };
      outcome.transport = action;
      if (section !== undefined) outcome.section = section;
      if (repeat !== undefined && song.sections) outcome.repeat = repeat;
      return { ok: true, song, message: describeTransport(song, action, section, repeat) };
    }
    if (command.tool === "ask_user") {
      outcome.question ??= command.args.question;
      if (command.args.needs_capture) outcome.needsCapture = command.args.needs_capture;
      return { ok: true, song, message: command.args.question };
    }
    const undoing = command.args.action === "undo";
    const moved = (undoing ? undo : redo)(commit(history, song));
    if (!moved) return { ok: false, error: undoing ? "não há nada para desfazer" : "não há nada para refazer" };
    history = moved;
    return { ok: true, song: moved.present, message: undoing ? UNDONE : "Refiz a mudança." };
  };

  for (const step of steps) {
    const { tool } = step.call;
    let { args } = step.call;
    if (!step.parsed.ok) {
      outcome.results.push({ step, error: step.parsed.error, action: { tool, args, ok: false, message: explainInvalid(step.parsed.error) } });
      continue;
    }
    let { command } = step.parsed;
    const ownId = !step.known && "part_id" in command.args ? created.get(command.args.part_id) : undefined;
    if (ownId !== undefined) {
      command = { ...command, args: { ...command.args, part_id: ownId } } as Command;
      args = command.args;
    }
    if (created.size > 0) command = withOwnParts(command, seen, created);
    const result = run(step, command);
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

/** As listas de quem toca em cada seção também citam as partes pelo id que a IA esperava. */
function withOwnParts(command: Command, seen: Song, created: ReadonlyMap<string, string>): Command {
  const own = (id: string) => (seen.parts.some((p) => p.id === id) ? id : created.get(id) ?? id);
  if (command.tool === "set_sections") return { ...command, args: { sections: command.args.sections.map((s) => (s.parts ? { ...s, parts: s.parts.map(own) } : s)) } };
  if (command.tool === "edit_section" && command.args.parts) return { ...command, args: { ...command.args, parts: command.args.parts.map(own) } };
  return command;
}

function describeTransport(song: Song, action: keyof typeof TRANSPORT_MESSAGES, section: string | undefined, repeat: boolean | undefined): string {
  if (action === "pause") return TRANSPORT_MESSAGES.pause;
  if (section !== undefined) return repeat ? `Repetindo só ${inSections(song.sections!, [section]).replace(/^n/, "")}.` : `Tocando a partir d${inSections(song.sections!, [section]).slice(1)}.`;
  return repeat === false && song.sections ? "Tocando a música inteira." : TRANSPORT_MESSAGES[action];
}

/** O detalhe da validação vem em inglês e só interessa à IA. */
function explainInvalid(error: string): string {
  if (error.startsWith("bpm:")) return `o andamento precisa ficar entre ${BPM_RANGE.min} e ${BPM_RANGE.max} BPM`;
  return error.startsWith("função desconhecida") ? "essa função ainda não existe aqui" : "um dos valores do pedido não vale aqui";
}

/** Os passos entram na música como ela está agora, não na cópia que a IA viu. */
async function apply(store: SongStore, steps: readonly Step[], capture?: Capture): Promise<{ outcome: Outcome; view: SongView }> {
  const { result, view } = await store.update((history) => {
    const outcome = perform(history, steps, capture, store.reservedIds);
    return { history: outcome.history, result: outcome };
  });
  return { outcome: result, view };
}

/** Um pedido da pessoa, do começo ao fim. `signal` avisa que ela desistiu: a música não muda mais. */
export async function runTurn({ brain, store, log = console.error }: TurnDeps, request: TurnRequest, signal?: AbortSignal): Promise<TurnResponse> {
  const started = performance.now();
  const { text, audio, capture, context } = request;
  const input: BrainInput = { song: store.song, context, text, audio, capture, signal };
  const reservedIds = store.reservedIds;
  const steps: Step[] = [];
  try {
    const first = await decide(brain, input);
    // Texto junto de funções pode prometer algo que foi recusado; só vale quando veio sozinho.
    let answer = first.calls.length === 0 ? first.text : undefined;
    let usage = first.usage;
    steps.push(...prepare(first.calls, input.song));

    // Ensaio: mostra o que seria recusado, sem mexer na música.
    const trial = perform(store.history, steps, capture, reservedIds);
    // Pedir de novo não cria algo para desfazer, então history fica de fora.
    const refused = trial.results.filter((r) => !r.action.ok && r.action.tool !== "history");
    if (refused.length > 0) {
      const song = trial.history.present;
      const second = await retry(brain, {
        ...input, song,
        retry: { calls: refused.map((r) => r.step.call), errors: refused.map((r) => r.error!) },
      }, log);
      usage = addUsage(usage, second?.usage);
      if (second?.calls.length === 0) answer = second.text;
      else if (second) {
        const kept = trial.results.filter((r) => r.action.ok).map((r) => r.step);
        const corrected = prepare(second.calls, song).filter((step) => {
          const same = kept.find((k) => isRepeat(step, k));
          // Achando que criava outra parte, a IA pode chamá-la de "baixo-2" nas próximas funções.
          if (same && step.expectedIds) same.expectedIds?.push(...step.expectedIds);
          return !same;
        });
        steps.splice(0, steps.length, ...kept, ...corrected);
      }
    }

    const { outcome, view } = await apply(store, steps, capture);
    const question = outcome.question ?? (steps.length === 0 && !answer ? FALLBACK_QUESTION : undefined);
    return {
      ...view,
      actions: outcome.results.map((r) => r.action),
      transport: outcome.transport,
      section: outcome.section,
      repeat: outcome.repeat,
      question,
      needsCapture: outcome.needsCapture,
      say: summarize(outcome, question, answer),
      brain: brain.kind,
      latencyMs: Math.round(performance.now() - started),
      usage,
    };
  } finally {
    for (const { newId } of steps) if (newId !== undefined) reservedIds.delete(newId);
  }
}

/** Depois que a pessoa desiste, nem a resposta nem o erro da IA interessam. */
async function decide(brain: Brain, input: BrainInput): Promise<BrainDecision> {
  const checkCancelled = () => { if (input.signal?.aborted) throw new CancelledError(); };
  checkCancelled();
  try {
    return await brain.decide(input);
  } finally {
    checkCancelled();
  }
}

/** Se a segunda tentativa falhar, vale o que deu certo na primeira. */
async function retry(brain: Brain, input: BrainInput, log: Log): Promise<BrainDecision | null> {
  try {
    return await decide(brain, input);
  } catch (error) {
    if (error instanceof CancelledError) throw error;
    log(`A segunda tentativa falhou. ${describeError(error)}`);
    return null;
  }
}

/** Um comando de botão. Se for recusado, vira erro e a música fica como estava. */
export async function runCommand({ brain, store }: TurnDeps, request: CommandRequest): Promise<TurnResponse> {
  const started = performance.now();
  const steps = prepare([{ tool: request.tool, args: request.args }], store.song);
  const { outcome, view } = await apply(store, steps, request.capture);
  const newId = steps[0]!.newId;
  if (newId !== undefined) store.reservedIds.delete(newId);
  const action = outcome.results[0]!.action;
  if (!action.ok) throw new RequestError(`${capitalize(action.message)}.`, steps[0]!.parsed.ok ? 422 : 400);
  return {
    ...view,
    actions: [action],
    transport: outcome.transport,
    section: outcome.section,
    repeat: outcome.repeat,
    question: outcome.question,
    needsCapture: outcome.needsCapture,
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
