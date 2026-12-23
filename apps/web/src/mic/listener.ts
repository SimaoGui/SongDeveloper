import type { Heard } from "./analyse.ts";
import { hear, type HearJob } from "./hear.ts";
import type { ListenMessage, ListenReply } from "./listen.worker.ts";

/** Um minuto de canto em um computador lento leva uns 12 s. Passou disto, algo travou. */
const PATIENCE_MS = 40_000;

interface Waiting { done(heard: Heard): void; failed(error: Error): void }
export type WorkerLike = Pick<Worker, "terminate"> & {
  postMessage(message: ListenMessage, transfer: Transferable[]): void;
  onmessage: ((event: MessageEvent<ListenReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
};

/** Um canto que o Worker ouve enquanto ele acontece. No fim só falta procurar a melodia. */
export class Following {
  /** Amostras já entregues, contadas do começo da gravação. */
  sent = 0;
  constructor(readonly worker: WorkerLike, readonly sampleRate: number, readonly denoise: boolean) {
    worker.postMessage({ type: "follow", sampleRate, denoise }, []);
  }
  /** Fica com `samples`: quem chama não pode mais usar. */
  push(samples: Float32Array<ArrayBuffer>): void {
    this.sent += samples.length;
    this.worker.postMessage({ type: "sound", samples }, [samples.buffer]);
  }
}

/**
 * Mede o canto fora da linha principal. Lá, meio segundo de conta deixaria o loop sem notas para tocar.
 * Se o navegador não abrir o Worker, mede aqui mesmo: a música falha um instante, mas o canto não se perde.
 */
export class Listener {
  #worker: WorkerLike | null = null;
  #broken = false;
  #count = 0;
  readonly #waiting = new Map<number, Waiting>();
  constructor(readonly createWorker: () => WorkerLike, readonly direct: (job: HearJob) => Heard | Promise<Heard> = hear) {}

  /** Abre o Worker antes da hora, para o código já estar carregado quando a pessoa terminar de cantar. */
  warm(): void {
    if (this.#worker || this.#broken) return;
    try {
      const worker = this.createWorker();
      worker.onmessage = ({ data }) => {
        const waiting = this.#waiting.get(data.id);
        this.#waiting.delete(data.id);
        if ("heard" in data) waiting?.done(data.heard); else waiting?.failed(new NotHeard(data.error));
      };
      worker.onerror = () => { this.#broken = true; this.#drop(new WorkerLost()); };
      this.#worker = worker;
    } catch { this.#broken = true; }
  }

  /** Começa a ouvir um canto que ainda vai acontecer. Devolve null se não há Worker: aí ele é ouvido inteiro no fim. */
  follow(sampleRate: number, denoise: boolean): Following | null {
    this.warm();
    return this.#worker && new Following(this.#worker, sampleRate, denoise);
  }

  async hear(job: HearJob, following: Following | null = null): Promise<Heard> {
    this.warm();
    const { samples, sampleRate } = job.recording;
    const worth = following?.worker === this.#worker && job.mode === "melodia" && following.denoise === job.denoise && following.sampleRate === sampleRate && following.sent <= samples.length;
    try {
      if (worth) {
        try { return await this.#ask(job, following.sent); }
        catch (error) { if (!(error instanceof NotHeard)) throw error; }
      }
      return await this.#ask(job);
    } catch (error) {
      if (!(error instanceof WorkerLost)) throw error;
      return this.direct(job);
    }
  }

  #ask(job: HearJob, sent?: number): Promise<Heard> {
    const worker = this.#worker;
    if (!worker) return Promise.reject(new WorkerLost());
    const id = ++this.#count;
    // A cópia vai sem custo para o Worker; a original fica aqui, para ouvir de novo de outro jeito.
    const samples = job.recording.samples.slice(sent);
    return new Promise<Heard>((resolve, reject) => {
      const timer = setTimeout(() => this.#drop(new Error("o detector não respondeu")), PATIENCE_MS);
      const settle = () => clearTimeout(timer);
      this.#waiting.set(id, { done: (heard) => { settle(); resolve(heard); }, failed: (error) => { settle(); reject(error); } });
      worker.postMessage({ type: "hear", id, job: { ...job, recording: { ...job.recording, samples } }, followed: sent !== undefined }, [samples.buffer]);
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
/** O Worker segue de pé, mas esta gravação deu erro. */
class NotHeard extends Error {}
export class Cancelled extends Error {}

export const listener = new Listener(() => new Worker(new URL("./listen.worker.ts", import.meta.url), { type: "module" }));
