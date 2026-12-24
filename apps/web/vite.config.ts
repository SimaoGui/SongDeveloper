import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { privateHost } from "../server/src/private-host.ts";

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig(({ mode }) => {
  // Só a porta e o endereço privado saem do .env. A chave do Gemini nunca pode chegar aqui.
  const env = { ...loadEnv(mode, projectRoot, ["PORT", "SONGDEV_PRIVATE_HOST"]), ...process.env };
  const proxy = { "/api": { target: `http://127.0.0.1:${env.PORT || 8787}` } };
  const phone = privateHost(env);
  const allowedHosts = phone ? [phone] : [];
  return {
    plugins: [react()],
    server: { host: "127.0.0.1", port: 5173, strictPort: true, proxy, allowedHosts },
    preview: { host: "127.0.0.1", port: 5173, strictPort: true, proxy, allowedHosts },
    build: { target: "es2023" },
  };
});
