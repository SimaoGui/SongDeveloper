import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig(({ mode }) => {
  // Só a porta sai do .env. A chave do Gemini nunca pode chegar aqui.
  const { PORT } = { ...loadEnv(mode, projectRoot, "PORT"), ...process.env };
  const proxy = { "/api": { target: `http://127.0.0.1:${PORT || 8787}` } };
  return {
    plugins: [react()],
    server: { host: "127.0.0.1", port: 5173, strictPort: true, proxy },
    preview: { host: "127.0.0.1", port: 5173, strictPort: true, proxy },
    build: { target: "es2023" },
  };
});
