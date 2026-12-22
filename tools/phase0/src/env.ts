import { existsSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const REAL_SAMPLES = resolve(ROOT, "data/samples");
export const SYNTHETIC_SAMPLES = resolve(ROOT, "data/sintetico");
/** O gerador deixa este arquivo na pasta, para um áudio sintético nunca passar por gravação de verdade. */
export const SYNTHETIC_MARKER = "SINTETICO.txt";

/** Lê o .env da raiz, se existir. Não troca o que já está no ambiente. */
export function loadEnv(): void {
  const file = resolve(ROOT, ".env");
  if (existsSync(file)) process.loadEnvFile(file);
}

/** O arquivo foi chamado direto no terminal, e não importado? */
export const isMain = (moduleUrl: string): boolean => {
  const entry = process.argv[1];
  return entry !== undefined && existsSync(entry) && moduleUrl === pathToFileURL(realpathSync(entry)).href;
};

/** Mostra só a mensagem: são erros de uso, e a pilha não ajuda quem está gravando. */
export async function runCli(main: () => Promise<number>): Promise<void> {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(`Erro: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
