import type { Key } from "@songdev/core";
import type { DrumProfile, Recording } from "@songdev/listen";
import type { Heard, Placing, SingMode } from "./analyse.ts";
import { hear } from "./hear.ts";
import type { ListenJob, ListenReply } from "./listen.worker.ts";

/** Um minuto de canto em um computador lento leva uns 12 s. Passou disto, algo travou. */
const PATIENCE_MS = 40_000;

interface Waiting { done(heard: Heard): void; failed(error: Error): void }
export type WorkerLike = Pick<Worker, "postMessage" | "terminate"> & {
  onmessage: ((event: MessageEvent<ListenReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
};

/**
 * Mede o canto fora da linha principal. Lá, meio segundo de conta deixaria o loop sem notas para tocar.
 * Se o navegador não abrir o Worker, mede aqui mesmo: a música falha um instante, mas o canto não se perde.
 */
export class Listener {
  #worker: WorkerLike | null = null;
  #broken = false;
  #count = 0;
  readonly #waiting = new Map<number, Waiting>();
  constructor(readonly createWorker: () => WorkerLike, readonly direct: (...job: Parameters<typeof hear>) => Heard | Promise<Heard> = hear) {}

  /** Abre o Worker antes da hora, para o código já estar carregado quando a pessoa terminar de cantar. */
  warm(): void {
    if (this.#worker || this.#broken) return;
    try {
      const worker = this.createWorker();
      worker.onmessage = ({ data }) => {
        const waiting = this.#waiting.get(data.id);
        this.#waiting.delete(data.id);
        if ("heard" in data) waiting?.done(data.heard); else waiting?.failed(new Error(data.error));
      };
      worker.onerror = () => { this.#broken = true; this.#drop(new WorkerLost()); };
      this.#worker = worker;
    } catch { this.#broken = true; }
  }

  async hear(recording: Recording, mode: SingMode, placing: Placing, key: Key | null, profile?: DrumProfile, denoise = false): Promise<Heard> {
    this.warm();
    try { return await this.#ask({ mode, placing, key, profile, denoise }, recording); }
    catch (error) {
      if (!(error instanceof WorkerLost)) throw error;
      return this.direct(recording, mode, placing, key, profile, denoise);
    }
  }

  #ask(job: Omit<ListenJob, "id" | "recording">, recording: Recording): Promise<Heard> {
    const worker = this.#worker;
    if (!worker) return Promise.reject(new WorkerLost());
    const id = ++this.#count;
    // A cópia vai sem custo para o Worker; a original fica aqui, para ouvir de novo de outro jeito.
    const samples = recording.samples.slice();
    return new Promise<Heard>((resolve, reject) => {
      const timer = setTimeout(() => this.#drop(new Error("o detector não respondeu")), PATIENCE_MS);
      const settle = () => clearTimeout(timer);
      this.#waiting.set(id, { done: (heard) => { settle(); resolve(heard); }, failed: (error) => { settle(); reject(error); } });
      worker.postMessage({ ...job, id, recording: { ...recording, samples } } satisfies ListenJob, [samples.buffer]);
    });
  }

  /** A pessoa desistiu: parar a conta deixa o Worker livre para o próximo canto. */
  cancel(): void { if (this.#waiting.size > 0) { this.#drop(new Cancelled()); this.warm(); } }

  /** Encerra o Worker e devolve o erro a quem esperava. O próximo pedido abre outro, se ainda der. */
  #drop(error: Error): void {
    this.#worker?.terminate();
    this.#worker = null;
    const waiting = [...this.#waiting.values()];
    this.#waiting.clear();
    for (const w of waiting) w.failed(error);
  }
}

class WorkerLost extends Error {}
export class Cancelled extends Error {}

export const listener = new Listener(() => new Worker(new URL("./listen.worker.ts", import.meta.url), { type: "module" }));
