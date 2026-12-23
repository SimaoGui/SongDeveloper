import type { ApiError, Capture, Health, SampleList, Song, SongView, TurnRequest, TurnResponse } from "@songdev/core";

/** Erro já escrito para a pessoa ler. */
export class RequestError extends Error { override readonly name = "RequestError"; }

const NO_SERVER = "Não consegui falar com o servidor. Confira se ele está ligado (npm run dev) e tente de novo.";
const SLOW = "O servidor demorou demais para responder. A música continua como estava; tente de novo.";

async function call<T>(path: string, body?: unknown, timeoutMs = 15_000): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      signal: AbortSignal.timeout(timeoutMs),
      ...(body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch (error) {
    throw new RequestError(error instanceof DOMException && error.name === "TimeoutError" ? SLOW : NO_SERVER);
  }
  const data: unknown = await response.json().catch(() => null);
  if (response.ok && data !== null) return data as T;
  // Sem corpo JSON, quem respondeu foi o proxy: o servidor está fora do ar.
  throw new RequestError((data as ApiError | null)?.error ?? NO_SERVER);
}

export const api = {
  health: () => call<Health>("health"),
  song: () => call<SongView>("song"),
  command: (tool: string, args: unknown, capture?: Capture) => call<TurnResponse>("command", { tool, args, capture }),
  open: (song: Song) => call<SongView>("open", { song }),
  turn: (request: TurnRequest) => call<TurnResponse>("turn", request, 90_000),
  samples: () => call<SampleList>("samples"),
  saveSample: (id: string, wavBase64: string) => call<SampleList>("samples", { id, wavBase64 }, 30_000),
};

export const errorText = (error: unknown): string =>
  error instanceof Error && (error.name === "RequestError" || error.name === "MicError") ? error.message : "Algo deu errado aqui na tela. Tente de novo.";
