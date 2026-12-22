import type { Recording } from "@songdev/listen";
import { assemble, type Block } from "./blocks.ts";
import { MicError, toMicError } from "./errors.ts";

/** Se o navegador não informa o atraso da entrada, este é um valor comum em computadores. */
const TYPICAL_INPUT_LATENCY = 0.02;
/** Quanto guardar antes do botão, para não cortar a primeira sílaba. */
const MEMORY_SECONDS = 0.6;

/** Microfone aberto. Entrega mono em Float32, sem os filtros de chamada, que estragam a altura do canto. */
export class Microphone {
  readonly inputLatency: number;
  readonly #listeners = new Set<(block: Block) => void>();
  readonly #recorders = new Set<Block[]>();
  #memory: Block[] = [];
  #closed = false;
  /** Chamado se o microfone sumir no meio do uso: cabo solto ou permissão retirada. */
  onLost: (() => void) | null = null;

  private constructor(readonly ctx: AudioContext, readonly stream: MediaStream, readonly node: AudioWorkletNode, readonly source: MediaStreamAudioSourceNode) {
    const track = stream.getAudioTracks()[0];
    if (track) track.onended = () => this.onLost?.();
    const settings = track?.getSettings() as (MediaTrackSettings & { latency?: number }) | undefined;
    this.inputLatency = settings?.latency && settings.latency < 0.5 ? settings.latency : TYPICAL_INPUT_LATENCY;
    node.port.onmessage = ({ data }: MessageEvent<{ quadro: number; amostras: Float32Array }>) => this.#receive({ frame: data.quadro, samples: data.amostras });
  }

  static async open(ctx: AudioContext): Promise<Microphone> {
    if (!window.isSecureContext) throw new MicError("insecure");
    if (!navigator.mediaDevices?.getUserMedia || !ctx.audioWorklet) throw new MicError("unsupported");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 1 } },
      });
    } catch (error) { throw toMicError(error); }
    try {
      await loadWorklet(ctx);
      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, "captura", { numberOfInputs: 1, numberOfOutputs: 0 });
      source.connect(node);
      return new Microphone(ctx, stream, node, source);
    } catch {
      for (const track of stream.getTracks()) track.stop();
      throw new MicError("worklet");
    }
  }

  get live(): boolean { return !this.#closed && this.stream.getAudioTracks().some((t) => t.readyState === "live"); }

  #receive(block: Block): void {
    const oldest = block.frame - MEMORY_SECONDS * this.ctx.sampleRate;
    this.#memory = [...this.#memory.filter((b) => b.frame > oldest), block];
    for (const blocks of this.#recorders) blocks.push(block);
    for (const listener of this.#listeners) listener(block);
  }

  onBlock(listener: (block: Block) => void): () => void { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }

  record(): Take {
    const blocks = [...this.#memory];
    this.#recorders.add(blocks);
    return new Take(this, blocks, () => this.#recorders.delete(blocks));
  }

  close(): void {
    this.#closed = true;
    this.source.disconnect();
    this.node.port.onmessage = null;
    this.node.port.postMessage("parar");
    this.node.disconnect();
    for (const track of this.stream.getTracks()) { track.onended = null; track.stop(); }
  }
}

/** Gravação em andamento. O corte é decidido no fim, em tempo do AudioContext. */
export class Take {
  constructor(readonly mic: Microphone, readonly blocks: readonly Block[], readonly detach: () => void) {}

  /** Espera o microfone entregar o áudio até `to` e devolve o trecho, com a primeira amostra exatamente em `from`. */
  async finish(from: number, to: number): Promise<Recording> {
    const { sampleRate } = this.mic.ctx;
    const last = () => { const b = this.blocks.at(-1); return b ? b.frame + b.samples.length : 0; };
    const patience = performance.now() + Math.max(0, to - this.mic.ctx.currentTime) * 1000 + 400;
    while (last() < to * sampleRate && performance.now() < patience) await new Promise((done) => setTimeout(done, 10));
    this.detach();
    return assemble(this.blocks, from * sampleRate, Math.min(to * sampleRate, Math.max(last(), from * sampleRate)), sampleRate);
  }

  cancel(): void { this.detach(); }
}

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();
function loadWorklet(ctx: AudioContext): Promise<void> {
  let ready = loaded.get(ctx);
  if (!ready) {
    ready = ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}captura-worklet.js`);
    ready.catch(() => loaded.delete(ctx));
    loaded.set(ctx, ready);
  }
  return ready;
}
