import { applyCommand, emptySong, guessKey, keyLabel, midiToHz } from "@songdev/core";
import type { DetectedNote, Recording } from "@songdev/listen";
import { afterEach, describe, expect, it, vi } from "vitest";
import { firstPass, fitToLoop, pastLoop, suggestKey, type Fit, type Heard } from "../src/mic/analyse.ts";
import { Listener, type WorkerLike } from "../src/mic/listener.ts";

const FIT: Fit = { bpm: 120, loopBeats: 16, startBeat: 0, fromStart: false, strength: 1, key: null, fromFirst: false };
const sung = (midi: number, startSec: number, durationSec = 0.4): DetectedNote => ({ midi, hz: midiToHz(midi), startSec, durationSec, confidence: 1, level: 0.8 });
const melody = (...notes: DetectedNote[]): Heard => ({ mode: "melodia", notes, hits: [] });
const pitches = (heard: Heard, fit: Fit, edits?: Map<number, string | null>) => fitToLoop(heard, fit, edits).capture.notes.map((n) => `${n.pitch}@${n.startBeat}`);

describe("canto no loop", () => {
  it("quem canta mais de uma volta fica com a primeira", () => {
    const events = [0.5, 1, 4, 8.4, 8.5, 9].map((startSec) => ({ startSec }));
    expect(firstPass(events, FIT).map((e) => e.startSec)).toEqual([0.5, 1, 4, 8.4]);
  });

  it("quem entra adiantado na contagem começa no tempo 0, e com o loop tocando fica no fim da volta", () => {
    // A gravação começa 150 ms antes do tempo 0; a primeira nota sai 80 ms adiantada.
    const heard = melody(sung(57, 0.07), sung(60, 0.65), sung(64, 1.15));
    const counted: Fit = { ...FIT, startBeat: -0.3, fromStart: true };
    for (const strength of [0, 0.35, 1]) expect(fitToLoop(heard, { ...counted, strength }).capture.notes[0]).toMatchObject({ pitch: "A3", startBeat: 0 });
    expect(pitches(heard, counted)).toEqual(["A3@0", "C4@1", "E4@2"]);
    const early = melody(sung(57, 0), sung(60, 0.7));
    expect(pitches(early, { ...FIT, startBeat: 15.5 })).toEqual(["C4@1", "A3@15.5"]);
  });

  it("a volta de quem entrou adiantado conta a partir do tempo 0", () => {
    // A última nota cai na batida 15,75: ainda é a primeira volta.
    const heard = melody(sung(57, 0), sung(60, 0.15 + 15.75 / 2));
    const counted: Fit = { ...FIT, startBeat: -0.3, fromStart: true };
    expect(pastLoop(heard, counted)).toBeNull();
    expect(pitches(heard, counted)).toEqual(["A3@0", "C4@15.75"]);
  });

  it("diz quanto passou do loop e em que tamanho tudo cabe", () => {
    const heard = melody(...Array.from({ length: 24 }, (_, i) => sung(60 + (i % 5), i * 0.5)));
    expect(pastLoop(heard, FIT)).toEqual({ lost: 8, bars: 8 });
    expect(pastLoop(heard, { ...FIT, loopBeats: 32 })).toBeNull();
    const long = melody(...Array.from({ length: 80 }, (_, i) => sung(60, i * 0.5)));
    expect(pastLoop(long, FIT)).toEqual({ lost: 64, bars: null });
  });
});

describe("correções à mão", () => {
  const heard = melody(sung(57.2, 0), sung(60.1, 0.5), sung(64, 1));
  it("mudam só a nota escolhida e guardam o Hz cantado", () => {
    const { capture, sources } = fitToLoop(heard, FIT, new Map([[1, "C#4"], [2, null]]));
    expect(capture.notes.map((n) => n.pitch)).toEqual(["A3", "C#4"]);
    expect(capture.notes.map((n) => n.sungHz)).toEqual([heard.notes[0]!.hz, heard.notes[1]!.hz]);
    expect(sources).toEqual([0, 1]);
  });
  it("valem depois de mudar o encaixe, o tom e o começo", () => {
    const edits = new Map([[2, "F4"]]);
    expect(pitches(heard, { ...FIT, strength: 0.35, key: { tonic: "A", mode: "minor" } }, edits)[2]).toBe("F4@2");
    expect(pitches(heard, { ...FIT, startBeat: 14 }, edits)).toEqual(["F4@0", "A3@14", "C4@15"]);
  });
});

describe("tom sugerido pelo canto", () => {
  const E_MAJOR = [64, 66, 68, 69, 71, 73, 75, 76, 71, 68, 64];
  // Cantor comum: cada nota erra para um lado, e o ré♯ sai 60 cents baixo. Sozinho, ele viraria ré natural.
  const errors = [0.1, -0.3, 0.25, 0.3, -0.2, -0.35, -0.6, 0.2, 0.35, -0.1, 0];
  const heard = melody(...E_MAJOR.map((midi, i) => sung(midi + errors[i]!, i * 0.5)));

  it("puxa a nota desafinada para o tom, e o servidor chega ao mesmo tom", () => {
    const { key, trusted } = suggestKey(heard, FIT);
    expect([keyLabel(key!), trusted]).toEqual(["Mi maior", true]);
    expect(pitches(heard, FIT)[6]).toBe("D5@6");
    const { notes, hits } = fitToLoop(heard, { ...FIT, key }).capture;
    expect(notes[6]!.pitch).toBe("D#5");
    expect(guessKey(notes)).toEqual(key);
    const result = applyCommand(emptySong(), { tool: "add_part", args: { name: "teclado", instrument: "piano", events_from: "captured", pattern: "as_is", step_beats: 0.5 } }, { capture: { notes, hits }, newId: () => "a" });
    expect(result.ok && result.song.key).toEqual(key);
  });
  it("não mexe sozinho no canto de quem é preciso, nem em uma frase curta", () => {
    const precise = melody(...E_MAJOR.map((midi, i) => sung(midi - 0.4 + (i % 2) * 0.1, i * 0.5)));
    expect(suggestKey(precise, FIT).trusted).toBe(false);
    expect(suggestKey(melody(...heard.notes.slice(0, 7)), FIT).trusted).toBe(false);
    // Quatro notas certas: o palpite é um tom em que o dó nem existe.
    const short = melody(...[57, 60, 64, 62].map((midi, i) => sung(midi, i * 0.5)));
    expect(suggestKey(short, FIT).trusted).toBe(false);
    expect(pitches(short, FIT)).toEqual(["A3@0", "C4@1", "E4@2", "D4@3"]);
  });
  it("poucas notas diferentes não dizem um tom", () => {
    expect(suggestKey(melody(sung(60, 0), sung(64, 1)), FIT).key).toBeNull();
    expect(suggestKey(melody(), FIT)).toEqual({ key: null, trusted: false });
  });
});

describe("medida fora da linha principal", () => {
  afterEach(() => { vi.useRealTimers(); });
  const recording: Recording = { samples: Float32Array.of(0.1, 0.2), sampleRate: 48_000 };
  const answer = melody(sung(60, 0));
  function fake(react: (worker: WorkerLike, message: { id: number; recording: Recording }) => void) {
    const workers: (WorkerLike & { closed: boolean })[] = [];
    const create = () => {
      const worker: WorkerLike & { closed: boolean } = {
        closed: false, onmessage: null, onerror: null, terminate() { this.closed = true; },
        postMessage(message: { id: number; recording: Recording }) { queueMicrotask(() => react(worker, message)); },
      };
      workers.push(worker);
      return worker;
    };
    return { workers, create };
  }
  const reply = (worker: WorkerLike, data: object) => worker.onmessage?.({ data } as MessageEvent);

  it("usa um Worker só, e a gravação original continua inteira", async () => {
    let received: Recording | null = null;
    const { workers, create } = fake((worker, { id, recording: sent }) => { received = sent; reply(worker, { id, heard: answer }); });
    const listener = new Listener(create, () => { throw new Error("não devia medir aqui"); });
    expect(await listener.hear(recording, "melodia")).toEqual(answer);
    await listener.hear(recording, "melodia");
    expect(workers).toHaveLength(1);
    expect(received!.samples).toEqual(recording.samples);
    expect(received!.samples.buffer).not.toBe(recording.samples.buffer);
  });
  it("sem Worker, ou com ele quebrado no meio, mede na própria página", async () => {
    const direct = vi.fn(() => answer);
    expect(await new Listener(() => { throw new Error("bloqueado"); }, direct).hear(recording, "melodia")).toEqual(answer);
    const { workers, create } = fake((worker) => worker.onerror?.({} as ErrorEvent));
    expect(await new Listener(create, direct).hear(recording, "melodia")).toEqual(answer);
    expect(direct).toHaveBeenCalledTimes(2);
    expect(workers[0]!.closed).toBe(true);
  });
  it("erro do detector chega a quem pediu, sem medir de novo", async () => {
    const direct = vi.fn(() => answer);
    const { create } = fake((worker, { id }) => reply(worker, { id, error: "gravação inválida" }));
    await expect(new Listener(create, direct).hear(recording, "melodia")).rejects.toThrow("gravação inválida");
    expect(direct).not.toHaveBeenCalled();
  });
  it("um Worker travado é encerrado, e o próximo pedido abre outro", async () => {
    vi.useFakeTimers();
    let stuck = true;
    const { workers, create } = fake((worker, { id }) => { if (!stuck) reply(worker, { id, heard: answer }); });
    const listener = new Listener(create, () => answer);
    const first = expect(listener.hear(recording, "melodia")).rejects.toThrow("não respondeu");
    await vi.advanceTimersByTimeAsync(41_000);
    await first;
    expect(workers[0]!.closed).toBe(true);
    stuck = false;
    expect(await listener.hear(recording, "melodia")).toEqual(answer);
    expect(workers).toHaveLength(2);
  });
});
