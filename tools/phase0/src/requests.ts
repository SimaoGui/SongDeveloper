import type { Brain, BrainDecision } from "@songdev/server";
import { SONGS, captureFor, contextFor } from "./fixtures.ts";
import { scoreRequest, type RequestSample, type RequestScore } from "./score.ts";

/** "erro" é falha de rede, limite ou serviço: não diz nada sobre a escolha da função, então não conta nem a favor nem contra. */
export type RequestResult =
  | { sample: RequestSample; status: "sem gravação" }
  | { sample: RequestSample; status: "erro"; error: string }
  | { sample: RequestSample; status: "avaliado"; score: RequestScore; decision: BrainDecision; latencyMs: number };

export interface RequestRunOptions {
  brain: Brain;
  samples: RequestSample[];
  /** WAV do pedido falado, ou null se ainda não foi gravado. Ausente = manda a frase por texto. */
  readAudio?: (id: string) => Uint8Array | null;
  /** Pausa entre chamadas, para caber no limite por minuto da camada gratuita. */
  pauseMs: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

const RATE_LIMIT_WAIT_MS = 65_000;
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const isRateLimit = (error: unknown): boolean =>
  (error as { status?: unknown } | null)?.status === 429 || /\b429\b|RESOURCE_EXHAUSTED/.test(String(error));

/** Estimativa do plano: 4.000 tokens de entrada e 500 de saída por pedido. */
export const ESTIMATE = { inputTokens: 4000, outputTokens: 500, usdPerInput: 1.5e-6, usdPerOutput: 7.5e-6 } as const;
export const estimateUsd = (calls: number): number =>
  calls * (ESTIMATE.inputTokens * ESTIMATE.usdPerInput + ESTIMATE.outputTokens * ESTIMATE.usdPerOutput);

/**
 * Um pedido de cada vez, só a primeira resposta. O app dá uma segunda chance quando a música recusa a chamada;
 * aqui isso conta como erro, para medir a escolha do modelo e não o conserto.
 */
export async function runRequests({ brain, samples, readAudio, pauseMs, sleep = wait, log = () => {} }: RequestRunOptions): Promise<RequestResult[]> {
  const results: RequestResult[] = [];
  let called = false;
  let stopped: string | null = null;
  for (const sample of samples) {
    const audio = readAudio?.(sample.id);
    if (readAudio && !audio) { results.push({ sample, status: "sem gravação" }); continue; }
    if (stopped) { results.push({ sample, status: "erro", error: stopped }); continue; }

    const song = SONGS[sample.fixture];
    const capture = captureFor(sample);
    const input = {
      song, capture, context: contextFor(sample),
      ...(audio ? { audio: { mimeType: "audio/wav" as const, base64: Buffer.from(audio).toString("base64") } } : { text: sample.phrase }),
    };
    for (let attempt = 0; ; attempt++) {
      if (called && pauseMs > 0) await sleep(pauseMs);
      called = true;
      const startedAt = performance.now();
      try {
        const decision = await brain.decide(input);
        const latencyMs = performance.now() - startedAt;
        const score = scoreRequest(sample, decision.calls, song, capture);
        results.push({ sample, status: "avaliado", score, decision, latencyMs });
        log(`${sample.id}: ${score.ok ? "certo" : `errado (${score.reason})`}`);
        break;
      } catch (error) {
        if (isRateLimit(error) && attempt === 0) {
          log(`${sample.id}: limite de uso atingido. Esperando ${Math.round(RATE_LIMIT_WAIT_MS / 1000)} s para tentar de novo…`);
          await sleep(RATE_LIMIT_WAIT_MS);
          continue;
        }
        const message = error instanceof Error ? error.message : String(error);
        // Limite de novo depois da espera: é a cota do dia, e insistir só geraria mais recusas.
        if (isRateLimit(error)) stopped = "não chamado: o limite de uso da chave acabou";
        results.push({ sample, status: "erro", error: message });
        log(`${sample.id}: erro (${message})`);
        break;
      }
    }
  }
  return results;
}
