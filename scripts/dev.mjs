// Sobe o servidor e a tela juntos. Ctrl+C encerra os dois.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "apps/web/package.json"));
const vite = join(dirname(require.resolve("vite/package.json")), "bin/vite.js");

const start = (args, cwd) => spawn(process.execPath, args, { cwd, stdio: "inherit" });
const children = [
  start(["--import", "tsx", "--watch-path=apps/server/src", "--watch-path=packages/core/src", "apps/server/src/main.ts"], root),
  start([vite], join(root, "apps/web")),
];

let stopping = false;
const stop = (code) => {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  process.exitCode = code;
};
for (const child of children) child.on("exit", (code) => stop(code ?? 0));
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
