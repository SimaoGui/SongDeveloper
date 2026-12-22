export type MicProblem = "insecure" | "unsupported" | "denied" | "missing" | "busy" | "worklet" | "unknown";

const MESSAGES: Record<MicProblem, string> = {
  insecure: "O navegador só libera o microfone em endereço seguro. Abra por http://localhost:5173 ou http://127.0.0.1:5173.",
  unsupported: "Este navegador não dá acesso ao microfone. Tente o Chrome, o Edge ou o Firefox atualizado.",
  denied: "O microfone está bloqueado para esta página. Clique no cadeado ao lado do endereço, libere o microfone e tente de novo.",
  missing: "Não achei nenhum microfone. Conecte um e tente de novo.",
  busy: "O microfone está ocupado por outro programa. Feche a chamada ou o gravador e tente de novo.",
  worklet: "Não consegui ligar o gravador da página. Recarregue e tente de novo.",
  unknown: "O microfone não abriu. Confira se ele está conectado e tente de novo.",
};

export class MicError extends Error {
  override readonly name = "MicError";
  constructor(readonly problem: MicProblem) { super(`${MESSAGES[problem]} Enquanto isso, dá para escrever o pedido.`); }
}

const BY_NAME: Record<string, MicProblem> = {
  NotAllowedError: "denied", PermissionDeniedError: "denied", SecurityError: "insecure",
  NotFoundError: "missing", DevicesNotFoundError: "missing", OverconstrainedError: "missing",
  NotReadableError: "busy", TrackStartError: "busy", AbortError: "busy",
};

export function toMicError(error: unknown): MicError {
  if (error instanceof MicError) return error;
  const name = typeof error === "object" && error !== null && "name" in error ? String(error.name) : "";
  return new MicError(BY_NAME[name] ?? "unknown");
}
