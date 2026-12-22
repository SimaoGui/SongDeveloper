import type { BrainKind, Capture, Song, TurnRequest, TurnResponse } from "@songdev/core";

/** Quem decide quais funções chamar. Não altera a música. */
export interface Brain {
  readonly kind: BrainKind;
  readonly model: string | null;
  decide(input: BrainInput): Promise<BrainDecision>;
}

export interface BrainInput {
  song: Song;
  context: TurnRequest["context"];
  text?: string | undefined;
  audio?: TurnRequest["audio"];
  capture?: Capture | undefined;
  /** Segunda tentativa: o que foi pedido antes e o erro de cada chamada recusada. */
  retry?: { calls: ToolCall[]; errors: string[] } | undefined;
  /** Dispara quando a pessoa desiste de esperar. */
  signal?: AbortSignal | undefined;
}

export interface ToolCall { tool: string; args: unknown }

export interface BrainDecision {
  calls: ToolCall[];
  /** Resposta em texto, quando nenhuma função serve. */
  text?: string | undefined;
  usage?: TurnResponse["usage"];
}
