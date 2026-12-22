import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { openRnnoise, type Rnnoise } from "../src/index.ts";

/** O mesmo arquivo que o navegador carrega. */
export const rnnoiseFromDisk = (): Promise<Rnnoise> => openRnnoise(readFileSync(createRequire(import.meta.url).resolve("simple-rnnoise-wasm/rnnoise.wasm")));

/** Não limpa nada: só atrasa um quadro, como o RNNoise. Serve para conferir tempo e taxa. */
export function passThrough(): Rnnoise {
  const memory = new WebAssembly.Memory({ initial: 1 });
  const INPUT = 1024, OUTPUT = 8192;
  let held = new Float32Array(480);
  return {
    memory, newState: () => 1, deleteState: () => {}, getInput: () => INPUT, getVadProb: () => 1,
    pipe(_state, count) {
      new Float32Array(memory.buffer, OUTPUT, count).set(held);
      held = new Float32Array(memory.buffer, INPUT, count).slice();
      return OUTPUT;
    },
  };
}
