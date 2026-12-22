import {
  FinishReason, FunctionCallingConfigMode, GoogleGenAI, ThinkingLevel,
  type GenerateContentParameters, type GenerateContentResponse, type Part,
} from "@google/genai";
import { toolDeclarations } from "@songdev/core";
import { setTimeout as wait } from "node:timers/promises";
import type { Brain, BrainDecision, BrainInput, ToolCall } from "./brain.ts";
import { BrainError, redact } from "./errors.ts";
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
    return readResponse(await this.#generate(this.#buildRequest(input)));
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
      },
    };
  }

  async #generate(request: GenerateContentParameters): Promise<GenerateContentResponse> {
    const signal = AbortSignal.timeout(this.#timeoutMs);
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
      throw signal.aborted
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
    return new BrainError("O Gemini recusou este pedido. Tente dizer de outro jeito.", 502, detail);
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

function readResponse(response: GenerateContentResponse): BrainDecision {
  const candidate = response.candidates?.[0];
  const parts = candidate?.content?.parts ?? [];
  const calls: ToolCall[] = [];
  const texts: string[] = [];
  for (const part of parts) {
    if (part.functionCall) calls.push({ tool: part.functionCall.name ?? "", args: part.functionCall.args ?? {} });
    else if (part.text && !part.thought) texts.push(part.text);
  }
  const usage = readUsage(response.usageMetadata);
  const text = texts.join("").trim();
  if (calls.length > 0 || text) return { calls, text: text || undefined, usage };

  const reason = candidate?.finishReason;
  const broken = reason === FinishReason.MALFORMED_FUNCTION_CALL || reason === FinishReason.MALFORMED_RESPONSE || reason === FinishReason.UNEXPECTED_TOOL_CALL;
  if (broken || reason === FinishReason.MAX_TOKENS) return { calls, text: "Eu me enrolei nesse pedido. Pode repetir, ou pedir uma coisa de cada vez?", usage };
  if (response.promptFeedback?.blockReason || (reason && reason !== FinishReason.STOP)) return { calls, text: "Não posso atender esse pedido. Tente dizer de outro jeito.", usage };
  return { calls, usage };
}

function readUsage(meta: GenerateContentResponse["usageMetadata"]): BrainDecision["usage"] {
  if (!meta) return undefined;
  const inputTokens = (meta.promptTokenCount ?? 0) + (meta.toolUsePromptTokenCount ?? 0);
  // O raciocínio é cobrado como saída.
  const outputTokens = (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0);
  const usd = (inputTokens * USD_PER_MILLION.input + outputTokens * USD_PER_MILLION.output) / 1_000_000;
  return { inputTokens, outputTokens, usd };
}
