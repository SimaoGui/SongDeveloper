// Importar este arquivo não sobe o servidor; quem sobe é main.ts.
import type { Brain } from "./brain.ts";
import { DEFAULT_MODEL, HeliumBrain, THINKING_LEVELS, type ThinkingName } from "./helium.ts";
import { OfflineBrain } from "./offline.ts";

export type * from "./brain.ts";
export { createApp, type AppOptions } from "./app.ts";
export { BrainError, CancelledError, createLog, redact, RequestError, type Log } from "./errors.ts";
export { partIdFor } from "./ids.ts";
export { HeliumBrain, type GenAiClient, type HeliumOptions } from "./helium.ts";
export { OfflineBrain } from "./offline.ts";
export { privateHost } from "./private-host.ts";
export { buildUserMessage, SYSTEM_PROMPT } from "./prompt.ts";
export { SongStore, type StoreOptions } from "./store.ts";
export { runCommand, runTurn, type TurnDeps } from "./turn.ts";

/** Com chave, usa o Helium; sem chave, o modo simples. */
export function createBrain(env: Record<string, string | undefined>): Brain {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) return new OfflineBrain();
  const thinking = env.GEMINI_THINKING_LEVEL?.trim().toLowerCase() || "minimal";
  if (!Object.hasOwn(THINKING_LEVELS, thinking)) {
    throw new Error(`GEMINI_THINKING_LEVEL não aceita "${thinking}". Use ${Object.keys(THINKING_LEVELS).join(", ")}.`);
  }
  return new HeliumBrain({ apiKey, model: env.GEMINI_HELIUM_MODEL?.trim() || DEFAULT_MODEL, thinking: thinking as ThinkingName });
}
