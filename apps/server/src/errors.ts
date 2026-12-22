/** Falha ao falar com a IA. A mensagem já está em português e pode ir para a tela. */
export class BrainError extends Error {
  override readonly name = "BrainError";
  readonly status: 429 | 502 | 504;
  /** Detalhe técnico, só para o registro do servidor. */
  readonly detail: string | undefined;
  constructor(message: string, status: 429 | 502 | 504, detail?: string) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

/** Pedido que não dá para atender. A música não mudou. */
export class RequestError extends Error {
  override readonly name = "RequestError";
  readonly status: 400 | 403 | 413 | 415 | 422;
  constructor(message: string, status: 400 | 403 | 413 | 415 | 422) {
    super(message);
    this.status = status;
  }
}

const GOOGLE_KEY = /AIza[\w-]{20,}|AQ\.[\w.-]{20,}/g;
const LONG_BASE64 = /[A-Za-z0-9+/_-]{200,}={0,2}/g;

/** Tira chaves e trechos de áudio de um texto antes de registrar. */
export function redact(text: string, secrets: readonly string[] = []): string {
  let out = text;
  // Um valor curto demais não é chave, e trocá-lo estragaria o texto inteiro.
  for (const secret of secrets) if (secret.length >= 8) out = out.replaceAll(secret, "[chave]");
  return out.replace(GOOGLE_KEY, "[chave]").replace(LONG_BASE64, "[dados]").slice(0, 2000);
}

export type Log = (message: string) => void;
export const createLog = (secrets: readonly string[] = [], write: Log = console.error): Log =>
  (message) => write(redact(message, secrets));

export const describeError = (error: unknown): string =>
  error instanceof BrainError ? `${error.message} (${error.status}: ${error.detail ?? "sem detalhe"})`
  : error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error);

/** Quem pediu já foi embora: ninguém espera a resposta e a música não muda. */
export class CancelledError extends Error {
  override readonly name = "CancelledError";
  constructor() { super("O pedido foi cancelado. A música continua como estava."); }
}
