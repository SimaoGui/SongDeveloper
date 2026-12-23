import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { createApp, createBrain, createLog, privateHost, SongStore } from "./index.ts";

const root = resolve(import.meta.dirname, "../../..");
const envFile = join(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const log = createLog([process.env.GEMINI_API_KEY?.trim() ?? ""]);

async function start(): Promise<void> {
  const port = Number(process.env.PORT?.trim() || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`PORT precisa ser um número de 1 a 65535, e está como "${process.env.PORT}".`);

  const dataDir = resolve(root, process.env.SONGDEV_DATA_DIR?.trim() || "data");
  const brain = createBrain(process.env);
  const phone = privateHost(process.env);
  const store = await SongStore.open({ dir: dataDir, log });
  const app = createApp({ brain, store, samplesDir: join(dataDir, "samples"), webDist: join(root, "apps/web/dist"), log, ...(phone && { privateHost: phone }) });

  // Só este computador alcança o servidor. O celular chega pelo Tailscale, que roda aqui e repassa os pedidos.
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, () => {
    const mode = brain.kind === "helium" ? `usando o Gemini Helium (${brain.model})` : "no modo sem chave, com comandos simples por escrito";
    console.log(`SongDeveloper pronto em http://127.0.0.1:${port}, ${mode}.`);
    if (phone) console.log(`No celular, com o Tailscale ligado nos dois aparelhos: https://${phone}`);
  });
  server.on("error", (error: NodeJS.ErrnoException) => {
    log(error.code === "EADDRINUSE"
      ? `A porta ${port} já está em uso. Feche o outro programa ou mude PORT no arquivo .env.`
      : `O servidor não conseguiu abrir a porta ${port}: ${error.message}`);
    process.exit(1);
  });

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.close(() => { void store.flush().then(() => process.exit(0)); });
    // Um pedido ao Helium pode levar segundos; não vale segurar o encerramento por ele.
    setTimeout(() => { if ("closeAllConnections" in server) server.closeAllConnections(); }, 1000).unref();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

start().catch((error: unknown) => {
  log(`Não consegui iniciar. ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
