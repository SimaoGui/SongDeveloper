import type { InstrumentId, Song } from "@songdev/core";
import type { SampleLoader, Smplr } from "smplr";
import type { SampleSource } from "./mixer.ts";
import type { NoteOn, Voice } from "./voices.ts";

type Library = typeof import("smplr");
type SampledId = "piano" | "electric_piano" | "strings" | "bass_electric" | "bass_synth";
export const SAMPLED: readonly SampledId[] = ["piano", "electric_piano", "strings", "bass_electric", "bass_synth"];
const isSampled = (id: InstrumentId): id is SampledId => (SAMPLED as readonly InstrumentId[]).includes(id);

const FETCH_TIMEOUT_MS = 25_000;
/** O smplr ignora em silêncio um arquivo que falta. Aqui qualquer falha interrompe, e a parte segue no sintetizador. */
const storage = {
  async fetch(url: string): Promise<Response> {
    const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`gravação indisponível: ${response.status}`);
    return response;
  },
};

interface Port { instrument: SampledId; sampler: Smplr; out: GainNode; connected: AudioNode | null; ready: boolean }
let voices = 0;

/** Sons gravados, baixados da internet. Um tocador por parte, com os arquivos em comum. */
export class SampledSounds implements SampleSource {
  readonly #ports = new Map<string, Port>();
  constructor(readonly ctx: BaseAudioContext, readonly library: Library, readonly loader: SampleLoader) {}

  static async create(ctx: BaseAudioContext): Promise<SampledSounds> {
    const library = await import("smplr");
    return new SampledSounds(ctx, library, library.SampleLoader(ctx, { storage }));
  }

  /** Mesmos arquivos em outro contexto, para exportar o que se ouve. */
  async forContext(ctx: BaseAudioContext, song: Song): Promise<SampledSounds> {
    const copy = new SampledSounds(ctx, this.library, this.loader);
    await copy.prepare(song);
    return copy;
  }

  /** Baixa o que as partes usam. Rejeita se algum som não puder ser carregado. */
  async prepare(song: Song): Promise<void> {
    await Promise.all(song.parts.map(({ id, instrument }) => (isSampled(instrument) ? this.#open(id, instrument) : this.release(id))));
  }

  async #open(partId: string, instrument: SampledId): Promise<void> {
    const known = this.#ports.get(partId);
    if (known?.instrument === instrument) { await known.sampler.ready; return; }
    this.release(partId);
    const out = this.ctx.createGain();
    const sampler = this.#sampler(instrument, out);
    const port: Port = { instrument, sampler, out, connected: null, ready: false };
    this.#ports.set(partId, port);
    try { await sampler.ready; port.ready = true; }
    catch (error) { if (this.#ports.get(partId) === port) this.release(partId); throw error; }
  }

  #sampler(instrument: SampledId, destination: AudioNode): Smplr {
    const { SplendidGrandPiano, ElectricPiano, Soundfont } = this.library;
    // O motor já entrega cada nota na hora de agendar; a fila do smplr só atrapalharia.
    const scheduler = { schedule: (event: unknown, callback: (event: never) => void) => { callback(event as never); return () => {}; }, stop: () => {} };
    const common = { destination, storage, loader: this.loader, scheduler, volume: 100 };
    switch (instrument) {
      case "piano": return SplendidGrandPiano(this.ctx, common);
      case "electric_piano": return ElectricPiano(this.ctx, { ...common, instrument: "WurlitzerEP200" });
      case "strings": return Soundfont(this.ctx, { ...common, instrument: "string_ensemble_1" });
      case "bass_electric": return Soundfont(this.ctx, { ...common, instrument: "electric_bass_finger" });
      case "bass_synth": return Soundfont(this.ctx, { ...common, instrument: "synth_bass_1" });
    }
  }

  play(instrument: InstrumentId, partId: string, out: AudioNode, note: NoteOn): Voice | null {
    const port = this.#ports.get(partId);
    if (!port?.ready || port.instrument !== instrument) return null;
    if (port.connected !== out) { port.out.disconnect(); port.out.connect(out); port.connected = out; }
    const handle = port.sampler.start({
      note: note.midi, time: note.time, duration: note.seconds, velocity: Math.round(note.velocity * 127), stopId: `v${++voices}`,
    });
    return { start: note.time, end: note.time + note.seconds + 1, kill: (at) => handle.stop(at) };
  }

  release(partId: string): void {
    const port = this.#ports.get(partId);
    if (!port) return;
    this.#ports.delete(partId);
    port.sampler.dispose();
    port.out.disconnect();
  }

  dispose(): void { for (const id of [...this.#ports.keys()]) this.release(id); }
}
