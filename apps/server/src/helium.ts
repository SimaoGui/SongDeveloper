import {
  FinishReason, FunctionCallingConfigMode, GoogleGenAI, ThinkingLevel,
  type GenerateContentParameters, type GenerateContentResponse, type Part,
} from "@google/genai";
import { toolDeclarations } from "@songdev/core";
import { setTimeout as wait } from "node:timers/promises";
import type { Brain, BrainDecision, BrainInput, ToolCall } from "./brain.ts";
import { BrainError, CancelledError, redact } from "./errors.ts";
import { buildUserMessage, SYSTEM_PROMPT } from "./prompt.ts";

/** Preço por milhão de tokens em dólares, consultado em aistudio.google.com/docs/pricing em dezembro de 2026. */
const USD_PER_MILLION = { input: 1.5, output: 7.5 };
export const DEFAULT_MODEL = "gemini-helium";
/** Uma bateria de 8 compassos cabe com folga; o teto evita uma conta alta se o modelo se perder. */
const MAX_OUTPUT_TOKENS = 16_384;

export const THINKING_LEVELS = {
  minimal: ThinkingLevel.MINIMAL, low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH, xhigh: ThinkingLevel.XHIGH,
} as const;
export type ThinkingName = keyof typeof THINKING_LEVELS;

/** A única parte do SDK que usamos, para os testes não precisarem de rede. */
export interface GenAiClient {
  models: { generateContent(params: GenerateContentParameters): Promise<GenerateContentResponse> };
}

export interface HeliumOptions {
  apiKey: string;
  model?: string;
  thinking?: ThinkingName;
  /** Prazo total de um pedido, contando a nova tentativa. */
  timeoutMs?: number;
  retryDelayMs?: number;
  client?: GenAiClient;
}

export class HeliumBrain implements Brain {
  readonly kind = "helium";
  readonly model: string;
  #apiKey: string;
  #client: GenAiClient;
  #thinking: ThinkingName;
  #timeoutMs: number;
  #retryDelayMs: number;

  constructor({ apiKey, model = DEFAULT_MODEL, thinking = "minimal", timeoutMs = 20_000, retryDelayMs = 800, client }: HeliumOptions) {
    this.model = model;
    this.#apiKey = apiKey;
    this.#client = client ?? new GoogleGenAI({ apiKey, vertexai: false });
    this.#thinking = thinking;
    this.#timeoutMs = timeoutMs;
    this.#retryDelayMs = retryDelayMs;
  }

  async decide(input: BrainInput): Promise<BrainDecision> {
    return readResponse(await this.#generate(this.#buildRequest(input), input.signal));
  }

  #buildRequest(input: BrainInput): GenerateContentParameters {
    const parts: Part[] = [{ text: buildUserMessage(input) }];
    if (input.audio) parts.push({ inlineData: { mimeType: input.audio.mimeType, data: input.audio.base64 } });
    // Sem temperature, topP e topK: o guia do Helium manda tirar os três.
    return {
      model: this.model,
      contents: [{ role: "user", parts }],
      config: {
        systemInstruction: SYSTEM_PROMPT,
        tools: [{ functionDeclarations: toolDeclarations() }],
        // VALIDATED segue os esquemas das funções e ainda permite responder só com texto.
        toolConfig: { functionCallingConfig: { mode: FunctionCallingConfigMode.VALIDATED } },
        thinkingConfig: { thinkingLevel: THINKING_LEVELS[this.#thinking] },
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        // Ligado, o padrão do SDK, uma resposta em pedaços vira vários pedidos cobrados.
        automaticContinuation: false,
      },
    };
  }

  async #generate(request: GenerateContentParameters, cancelled?: AbortSignal): Promise<GenerateContentResponse> {
    const deadline = AbortSignal.timeout(this.#timeoutMs);
    const signal = cancelled ? AbortSignal.any([deadline, cancelled]) : deadline;
    const attempt = () => this.#client.models.generateContent({ ...request, config: { ...request.config, abortSignal: signal } });
    try {
      try {
        return await attempt();
      } catch (error) {
        if (signal.aborted || !isTemporary(error)) throw error;
        await wait(this.#retryDelayMs, undefined, { signal });
        return await attempt();
      }
    } catch (error) {
      if (cancelled?.aborted) throw new CancelledError();
      throw deadline.aborted
        ? new BrainError("O Helium demorou demais para responder. Tente de novo.", 504, `sem resposta em ${this.#timeoutMs} ms`)
        : this.#explain(error);
    }
  }

  /** O erro original não sai daqui: a mensagem do SDK pode repetir trechos do pedido. */
  #explain(error: unknown): BrainError {
    const status = statusOf(error);
    const message = error instanceof Error ? error.message : String(error);
    const detail = redact(`${status ?? "rede"}: ${message}`, [this.#apiKey]).slice(0, 500);
    if (status === 401 || status === 403 || (status === 400 && /api[ _]key/i.test(message))) {
      return new BrainError("A chave do Gemini não foi aceita. Confira GEMINI_API_KEY no arquivo .env e reinicie o app.", 502, detail);
    }
    if (status === 429) return new BrainError("O limite de uso do Gemini acabou por agora. Espere um pouco ou confira sua cota no Google AI Studio.", 429, detail);
    if (status === 404) return new BrainError(`O modelo ${this.model} não está disponível para esta chave. Confira GEMINI_HELIUM_MODEL no arquivo .env.`, 502, detail);
    if (status === undefined) return new BrainError("Não consegui falar com o Gemini. Confira a internet e tente de novo.", 502, detail);
    if (status >= 500) return new BrainError("O Gemini está com problemas agora. Tente de novo em instantes.", 502, detail);
    // Região sem suporte, modelo que não aceita uma opção, cota não configurada: repetir a frase não resolve.
    return new BrainError("O Gemini não aceitou a configuração do app. Não é problema do seu pedido: veja o motivo na janela do servidor.", 502, detail);
  }
}

function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

/** Sem status, o pedido nem chegou a ter resposta: foi a rede. */
function isTemporary(error: unknown): boolean {
  const status = statusOf(error);
  return status === undefined || status === 429 || status >= 500;
}

const COMPLETE: ReadonlySet<FinishReason | undefined> = new Set([undefined, FinishReason.FINISH_REASON_UNSPECIFIED, FinishReason.STOP]);
const REFUSED: ReadonlySet<FinishReason | undefined> = new Set([
  FinishReason.SAFETY, FinishReason.RECITATION, FinishReason.LANGUAGE, FinishReason.BLOCKLIST, FinishReason.PROHIBITED_CONTENT,
  FinishReason.SPII, FinishReason.ESCALATION, FinishReason.PUP_LIMITED_DISABLED, FinishReason.MODEL_ARMOR,
]);

function readResponse(response: GenerateContentResponse): BrainDecision {
  const usage = readUsage(response.usageMetadata);
  const candidate = response.candidates?.[0];
  const reason = candidate?.finishReason;
  if (response.promptFeedback?.blockReason || REFUSED.has(reason)) return { calls: [], text: "Não posso atender esse pedido. Tente dizer de outro jeito.", usage };
  // As funções que chegaram antes do corte fariam só uma parte do pedido, sem ninguém saber.
  if (!COMPLETE.has(reason)) return { calls: [], text: "Eu me enrolei nesse pedido. Pode repetir, ou pedir uma coisa de cada vez?", usage };

  const calls: ToolCall[] = [];
  const texts: string[] = [];
  for (const part of candidate?.content?.parts ?? []) {
    if (part.functionCall) calls.push({ tool: part.functionCall.name ?? "", args: part.functionCall.args ?? {} });
    else if (part.text && !part.thought) texts.push(part.text);
  }
  return { calls, text: texts.join("").trim() || undefined, usage };
}

function readUsage(meta: GenerateContentResponse["usageMetadata"]): BrainDecision["usage"] {
  if (!meta) return undefined;
  const inputTokens = (meta.promptTokenCount ?? 0) + (meta.toolUsePromptTokenCount ?? 0);
  // O raciocínio é cobrado como saída.
  const outputTokens = (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0);
  const usd = (inputTokens * USD_PER_MILLION.input + outputTokens * USD_PER_MILLION.output) / 1_000_000;
  return { inputTokens, outputTokens, usd };
}
