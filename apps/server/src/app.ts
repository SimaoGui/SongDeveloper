import { existsSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { commit, CommandRequestSchema, OpenRequestSchema, SampleUploadSchema, TurnRequestSchema, type ApiError, type Health } from "@songdev/core";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { z } from "zod";
import type { Brain } from "./brain.ts";
import { BrainError, CancelledError, createLog, describeError, RequestError, type Log } from "./errors.ts";
import { decodeWavBase64, listSamples, saveSample } from "./samples.ts";
import type { SongStore } from "./store.ts";
import { runCommand, runTurn } from "./turn.ts";

export interface AppOptions {
  brain: Brain;
  store: SongStore;
  /** Pasta das gravações da Fase 0. */
  samplesDir: string;
  /** Tela já compilada. Sem ela, só a API responde. */
  webDist?: string;
  /** Endereço privado do Tailscale que também pode entrar, sem https://. */
  privateHost?: string;
  log?: Log;
}

const MB = 1024 * 1024;
/** 14 milhões de caracteres de áudio em base64, mais o resto do pedido. */
const AUDIO_BODY = 15 * MB;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const portuguese = z.locales.pt().localeError;

/** Diz se um endereço é deste computador ou o endereço privado da pessoa. */
const ownAddress = (privateHost?: string) => (url: string): boolean => {
  try {
    const { protocol, hostname } = new URL(url);
    return (protocol === "http:" || protocol === "https:") && (LOCAL_HOSTS.has(hostname) || hostname === privateHost);
  } catch {
    return false;
  }
};

/**
 * Este servidor guarda a música e gasta a chave da pessoa, e qualquer site aberto no navegador
 * consegue mandar pedidos para 127.0.0.1. Conferir Host barra um domínio de fora que passe a
 * apontar para cá; conferir Origin barra os pedidos feitos por outras páginas. O Tailscale marca
 * com Tailscale-Funnel-Request o que vem da internet aberta, que usa o mesmo nome da rede privada.
 */
const onlyOwn = (isOwn: (url: string) => boolean): MiddlewareHandler => async (c, next) => {
  const host = c.req.header("host");
  const origin = c.req.header("origin");
  const fromInternet = c.req.header("tailscale-funnel-request") !== undefined;
  if (fromInternet || !isOwn(host === undefined ? c.req.url : `http://${host}`) || (origin !== undefined && !isOwn(origin))) {
    throw new RequestError("Este servidor só atende a tela do SongDeveloper neste computador ou no endereço privado do arquivo .env.", 403);
  }
  await next();
};

const onlyJson: MiddlewareHandler = async (c, next) => {
  const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (c.req.method === "POST" && type !== "application/json") throw new RequestError("Envie os dados em JSON (application/json).", 415);
  await next();
};

const limit = (maxSize: number) =>
  bodyLimit({ maxSize, onError: () => { throw new RequestError("O pedido ficou grande demais. Grave um trecho mais curto.", 413); } });

async function readBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError("O pedido não é um JSON válido.", 400);
  }
  const result = schema.safeParse(body, { error: portuguese });
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  const where = issue.path.length > 0 ? ` (${issue.path.join(".")})` : "";
  throw new RequestError(`Pedido inválido${where}: ${issue.message}.`, 400);
}

export function createApp({ brain, store, samplesDir, webDist, privateHost, log = createLog() }: AppOptions): Hono {
  const app = new Hono();
  const isOwn = ownAddress(privateHost);
  const deps = { brain, store, log };

  app.use(secureHeaders({ strictTransportSecurity: false }));
  app.use(onlyOwn(isOwn));
  app.use("/api/*", cors({ origin: (origin) => (isOwn(origin) ? origin : null), allowMethods: ["GET", "POST"], allowHeaders: ["Content-Type"] }));
  app.use("/api/*", onlyJson);

  app.get("/api/health", (c) => c.json<Health>({ ok: true, brain: brain.kind, model: brain.model }));
  app.get("/api/song", (c) => c.json(store.view()));
  app.post("/api/turn", limit(AUDIO_BODY), async (c) => c.json(await runTurn(deps, await readBody(c, TurnRequestSchema), c.req.raw.signal)));
  app.post("/api/command", limit(MB), async (c) => c.json(await runCommand(deps, await readBody(c, CommandRequestSchema))));
  app.post("/api/open", limit(AUDIO_BODY), async (c) => {
    const { song } = await readBody(c, OpenRequestSchema);
    const { view } = await store.update((history) => ({ history: commit(history, song), result: null }));
    return c.json(view);
  });
  app.get("/api/samples", async (c) => c.json(await listSamples(samplesDir)));
  app.post("/api/samples", limit(AUDIO_BODY), async (c) => {
    const { id, wavBase64 } = await readBody(c, SampleUploadSchema);
    const bytes = decodeWavBase64(wavBase64);
    if (!bytes) throw new RequestError("A gravação não é um arquivo WAV válido.", 400);
    await saveSample(samplesDir, id, bytes);
    return c.json(await listSamples(samplesDir));
  });
  app.all("/api/*", (c) => c.json<ApiError>({ error: "Esse endereço não existe na API." }, 404));

  if (webDist && existsSync(join(webDist, "index.html"))) {
    app.use(serveStatic({ root: webDist }));
    // Endereço sem extensão é uma página da tela, que decide sozinha o que mostrar.
    const page = serveStatic({ root: webDist, path: "index.html" });
    app.get("*", (c, next) => (/\.[^/]*$/.test(c.req.path) ? next() : page(c, next)));
  }
  app.notFound((c) => c.text("Página não encontrada. Com npm run dev, a tela abre no endereço que o Vite mostra no terminal.", 404));

  app.onError((error, c) => {
    // A página já foi embora e não lê esta resposta.
    if (error instanceof CancelledError) return c.json<ApiError>({ error: error.message }, 408);
    if (error instanceof RequestError) return c.json<ApiError>({ error: error.message }, error.status);
    if (error instanceof BrainError) {
      log(`Falha na IA. ${describeError(error)}`);
      return c.json<ApiError>({ error: error.message }, error.status);
    }
    log(`Erro inesperado em ${c.req.method} ${c.req.path}. ${describeError(error)}`);
    return c.json<ApiError>({ error: "Algo deu errado no servidor. A música continua como estava." }, 500);
  });
  return app;
}
