import { applyCommand, emptySong, guessKey, keyLabel, midiToHz } from "@songdev/core";
import { decodeWav, Ear, type DetectedNote, type Reading, type Recording } from "@songdev/listen";
import { afterEach, describe, expect, it, vi } from "vitest";
import { firstPass, fitToLoop, hearMelody, pastLoop, settle, suggestKey, type Fit, type Heard } from "../src/mic/analyse.ts";
import { encodePcm16, toBase64 } from "../src/audio/wav.ts";
import type { HearJob } from "../src/mic/hear.ts";
import type { ListenMessage } from "../src/mic/listen.worker.ts";
import { Cancelled, Listener, type WorkerLike } from "../src/mic/listener.ts";
import { rnnoiseFromDisk } from "../../../packages/listen/test/rnnoise.ts";
import { joinSpeech } from "../src/mic/speech.ts";
import { sungPart } from "../src/state/voice-playback.ts";
import { addNoise, mix, phrase, sing, speak } from "../../../packages/listen/test/voice.ts";

const FIT: Fit = { bpm: 120, loopBeats: 16, startBeat: 0, fromStart: false, strength: 1, help: "cantei", version: 0, key: null, fromFirst: false };
const sung = (midi: number, startSec: number, durationSec = 0.4): DetectedNote => ({ midi, hz: midiToHz(midi), startSec, durationSec, confidence: 1, level: 0.8 });
const melody = (...notes: DetectedNote[]): Heard => ({ mode: "melodia", notes, hits: [], readings: [], curves: [], laps: 1, joined: false });
const pitches = (heard: Heard, fit: Fit, edits?: Map<number, string | null>) => fitToLoop(heard, fit, edits).capture.notes.map((n) => `${n.pitch}@${n.startBeat}`);

describe("canto no loop", () => {
  it("quem canta mais de uma volta fica com a primeira", () => {
    expect(firstPass([1, 2, 8, 16.8, 17, 18], (beat) => beat, 16)).toEqual([1, 2, 8, 16.8]);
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

describe("linha da voz", () => {
  const curve = [0, 0.1, 0.2, 0.3].map((at): [number, number] => [at, 60]);
  it("quem entra um pouco antes da volta tem a nota e a linha no tempo 1", () => {
    const heard: Heard = { ...melody(sung(60, 0.95), sung(62, 1.5)), curves: [curve, curve] };
    const { notes, voice } = fitToLoop(heard, { ...FIT, startBeat: 14 }).capture;
    expect(notes.map((n) => n.startBeat)).toEqual([0, 1]);
    expect(voice!.map((piece) => piece[0]![0])).toEqual([0.1, 1]);
  });
  it("a nota do fim do loop não continua no começo dele", () => {
    const { voice } = fitToLoop({ ...melody(sung(60, 0)), curves: [curve] }, { ...FIT, startBeat: 15.75 }).capture;
    expect(voice!.flat().every(([at]) => at >= 15.75 && at <= 16)).toBe(true);
  });
});

describe("correções à mão", () => {
  const heard = melody(sung(57.2, 0), sung(60.1, 0.5), sung(64, 1));
  it("mudam só a nota escolhida e guardam o Hz cantado", () => {
    const { capture, marks } = fitToLoop(heard, FIT, new Map([[1, "C#4"], [2, null]]));
    expect(capture.notes.map((n) => n.pitch)).toEqual(["A3", "C#4"]);
    expect(capture.notes.map((n) => n.sungHz)).toEqual([heard.notes[0]!.hz, heard.notes[1]!.hz]);
    expect(marks.map((mark) => [mark.source, mark.sung, mark.changed])).toEqual([[0, "A3", false], [1, "C4", true]]);
  });
  it("valem depois de mudar o encaixe, o tom e o começo", () => {
    const edits = new Map([[2, "F4"]]);
    expect(pitches(heard, { ...FIT, strength: 0.35, help: "leve", key: { tonic: "A", mode: "minor" } }, edits)[2]).toBe("F4@2");
    expect(pitches(heard, { ...FIT, startBeat: 14 }, edits)).toEqual(["F4@0", "A3@14", "C4@15"]);
  });
});

describe("ajuda na afinação", () => {
  const E_MAJOR = [64, 66, 68, 69, 71, 73, 75, 76, 71, 68, 64];
  // Cantor comum: cada nota erra para um lado, e o ré♯ sai 60 cents baixo. Sozinho, ele viraria ré natural.
  const errors = [0.1, -0.3, 0.25, 0.3, -0.2, -0.35, -0.6, 0.2, 0.35, -0.1, 0];
  const read = (midis: readonly number[], doubt = 1): Reading => midis.map((midi, source) => ({ source, midi, step: source * 4, late: 0, length: 4, sure: source === 6 ? doubt : 1, others: source === 6 ? [midi - 1] : [] }));
  const heard: Heard = { ...melody(...E_MAJOR.map((midi, i) => sung(midi + errors[i]!, i * 0.5))), readings: [read(E_MAJOR, 0.4), read(E_MAJOR.map((midi, i) => (i === 6 ? 74 : midi)))] };

  it("cada nível mexe mais que o anterior, e a versão escolhida vale", () => {
    const key = suggestKey(heard, FIT);
    expect(keyLabel(key!)).toBe("Mi maior");
    expect(pitches(heard, { ...FIT, key })[6]).toBe("D5@6");
    expect(pitches(heard, { ...FIT, key, help: "leve" })[6]).toBe("D#5@6");
    expect(pitches(heard, { ...FIT, key, help: "inteligente" })[6]).toBe("D#5@6");
    expect(pitches(heard, { ...FIT, key, help: "inteligente", version: 1 })[6]).toBe("D5@6");
  });
  it("marca o que mudou e o que ficou em dúvida, até a pessoa escolher", () => {
    const smart: Fit = { ...FIT, help: "inteligente" };
    expect(fitToLoop(heard, smart).marks[6]).toEqual({ source: 6, sung: "D5", changed: true, doubtful: true, options: ["D#5", "D5"] });
    expect(fitToLoop(heard, smart).marks.filter((mark) => mark.doubtful)).toHaveLength(1);
    expect(fitToLoop(heard, smart, new Map([[6, "D5"]])).marks[6]).toEqual({ source: 6, sung: "D5", changed: false, doubtful: false, options: ["D#5", "D5"] });
    expect(fitToLoop(heard, FIT).marks.some((mark) => mark.doubtful)).toBe(false);
  });
  it("o servidor chega ao mesmo tom que a tela", () => {
    const { notes, hits } = fitToLoop(heard, { ...FIT, help: "inteligente" }).capture;
    expect(guessKey(notes)).toEqual(suggestKey(heard, FIT));
    const result = applyCommand(emptySong(), { tool: "add_part", args: { name: "teclado", instrument: "piano", events_from: "captured", pattern: "as_is", step_beats: 0.5 } }, { capture: { notes, hits }, newId: () => "a" });
    expect(result.ok && result.song.key).toEqual(guessKey(notes));
  });
  it("poucas notas diferentes não dizem um tom, e sem leitura o canto entra como saiu", () => {
    expect(suggestKey(melody(sung(60, 0), sung(64, 1)), FIT)).toBeNull();
    expect(suggestKey(melody(), FIT)).toBeNull();
    expect(pitches(melody(sung(60.2, 0), sung(64, 1)), { ...FIT, help: "inteligente" })).toEqual(["C4@0", "E4@2"]);
  });
  it("silêncio não vira nota", () => {
    expect(hearMelody(new Ear(48_000, null).finish(new Float32Array(48_000)), FIT, null)).toEqual({ mode: "melodia", notes: [], hits: [], readings: [], curves: [], laps: 1, joined: false });
  });
  it("a frase cantada duas vezes vira uma, com a voz da primeira, e dá para ficar só com ela", () => {
    const first = [57.3, 60.2, 63.7, 62.2, 59.8, 57.3], second = [56.9, 59.7, 64.2, 61.8, 60.3, 56.8];
    const { samples, sampleRate } = sing([...phrase(first, 0.5, "da"), ...phrase(second, 0.5, "da").map((note) => ({ ...note, startSec: note.startSec + 4 }))]);
    const listened = new Ear(sampleRate, null).finish(samples), placing: Fit = { ...FIT, loopBeats: 8 };
    const joined = hearMelody(listened, placing, null), alone = hearMelody(listened, placing, null, { join: false });
    expect([joined.laps, joined.joined, alone.laps, alone.joined]).toEqual([2, true, 2, false]);
    expect([joined.notes.length, alone.notes.length]).toEqual([6, 12]);
    [57.1, 59.95, 63.95, 62, 60.05, 57.05].forEach((midi, i) => expect(Math.abs(joined.notes[i]!.midi - midi)).toBeLessThan(0.15));
    expect(joined.curves).toEqual(alone.curves.slice(0, 6));
    expect(pastLoop(joined, placing)).toBeNull();
    expect(pitches(joined, placing)).toEqual(["A3@0.5", "C4@1.5", "E4@2.5", "D4@3.5", "C4@4.5", "A3@5.5"]);
  });
  it("o que a pessoa fala antes de cantar não vira nota, e a melodia vai para o tempo 1", () => {
    // Falou desde a contagem (batida -4) até a batida 3,6 e cantou a partir da 4,1, no andamento de 120.
    const { samples, sampleRate } = mix(speak([[0.2, 3.3]]), sing(phrase([57, 60, 64, 62, 60, 57], 0.5, "da", 4.05)));
    const listened = new Ear(sampleRate, null).finish(samples), placing: Fit = { ...FIT, startBeat: -4, fromStart: true };
    const heard = hearMelody(listened, placing, null);
    expect(heard.talk!.spoken).toEqual([[0, heard.talk!.sung![0]]]);
    expect(heard.notes).toHaveLength(6);
    expect(settle(placing, heard.talk, heard.notes[0])).toBe(placing);
    expect(pitches(heard, { ...placing, fromFirst: true })).toEqual(["A3@0", "C4@1", "E4@2", "D4@3", "C4@4", "A3@5"]);
    expect(pitches(heard, placing)[0]).toBe("A3@4");
    const { from, at, seconds } = sungPart(heard, { ...placing, fromFirst: true }, samples.length / sampleRate);
    expect(at + heard.notes[0]!.startSec - from).toBeCloseTo(0);
    expect(from + seconds).toBeCloseTo(heard.talk!.sung![1]);
    const all = hearMelody(listened, placing, null, { split: false });
    expect(all.talk).toBeUndefined();
    expect(all.notes.length).toBeGreaterThan(8);
  });
  it("sem fala, o que soou na contagem fica de fora, e quem cantou antes de ela acabar depois de falar não perde nota", () => {
    const { samples, sampleRate } = sing([{ midi: 57, startSec: 0.4, durationSec: 0.6 }, { midi: 60, startSec: 1.6, durationSec: 0.7 }, { midi: 64, startSec: 2.5, durationSec: 0.5 }]);
    const placing: Fit = { ...FIT, startBeat: -4, fromStart: true };
    const heard = hearMelody(new Ear(sampleRate, null).finish(samples), placing, null);
    expect(pitches(heard, placing)).toEqual(["C4@0", "E4@1"]);
    expect(sungPart(heard, placing, 3)).toEqual({ from: 0, at: -2, seconds: 3 });
    const spoke = { spoken: [[0, 0.5]] as [number, number][], sung: [0.5, 3] as [number, number], margin: 50 };
    expect(settle(placing, spoke, { startSec: 1 }).startBeat).toBe(12);
    expect(settle(placing, spoke, { startSec: 1.9 })).toBe(placing);
    expect(settle({ ...placing, fromStart: false }, spoke, { startSec: 1 }).startBeat).toBe(-4);
  });
  it("com o supressor, o ruído não vira nota e a pessoa pode ouvir a gravação limpa", async () => {
    const rnnoise = await rnnoiseFromDisk();
    const noise = new Float32Array(48_000 * 3);
    addNoise(noise, 0.03);
    expect(hearMelody(new Ear(48_000, rnnoise).finish(noise), FIT, null).notes).toEqual([]);
    const { samples, sampleRate } = sing(phrase([57, 60, 64], 0.5, "da"), { snrDb: 10 });
    const { notes, clean } = hearMelody(new Ear(sampleRate, rnnoise).finish(samples), FIT, null);
    expect(notes.map((n) => Math.round(n.midi))).toEqual([57, 60, 64]);
    expect(clean!.sampleRate).toBe(48_000);
  });
});

it("a fala que já esperava um canto e a que veio com ele viram uma só, com uma pausa no meio", () => {
  const speech = (seconds: number, value: number) => ({ mimeType: "audio/wav" as const, base64: toBase64(encodePcm16([new Float32Array(16_000 * seconds).fill(value)], 16_000)) });
  const { samples, sampleRate } = decodeWav(Uint8Array.from(atob(joinSpeech(speech(1, 0.5), speech(0.5, -0.25)).base64), (c) => c.charCodeAt(0)));
  expect([sampleRate, samples.length]).toEqual([16_000, 16_000 * 1.8]);
  [0.5, 0, -0.25].forEach((value, i) => expect(samples[[8000, 18_000, 25_000][i]!]).toBeCloseTo(value, 3));
});

describe("medida fora da linha principal", () => {
  afterEach(() => { vi.useRealTimers(); });
  const recording: Recording = { samples: Float32Array.of(0.1, 0.2, 0.3), sampleRate: 48_000 };
  const job: HearJob = { recording, mode: "melodia", placing: FIT, key: null, denoise: true, join: true, split: true };
  const answer = melody(sung(60, 0));
  type Asked = Extract<ListenMessage, { type: "hear" }>;
  function fake(react: (worker: WorkerLike, message: Asked) => void) {
    const workers: (WorkerLike & { closed: boolean })[] = [], messages: ListenMessage[] = [];
    const create = () => {
      const worker: WorkerLike & { closed: boolean } = {
        closed: false, onmessage: null, onerror: null, terminate() { this.closed = true; },
        postMessage(message) { messages.push(message); if (message.type === "hear") queueMicrotask(() => react(worker, message)); },
      };
      workers.push(worker);
      return worker;
    };
    return { workers, messages, create };
  }
  const reply = (worker: WorkerLike, data: object) => worker.onmessage?.({ data } as MessageEvent);

  it("usa um Worker só, e a gravação original continua inteira", async () => {
    let received: Recording | null = null;
    const { workers, create } = fake((worker, { id, job: { recording: sent } }) => { received = sent; reply(worker, { id, heard: answer }); });
    const listener = new Listener(create, () => { throw new Error("não devia medir aqui"); });
    expect(await listener.hear(job)).toEqual(answer);
    await listener.hear(job);
    expect(workers).toHaveLength(1);
    expect(received!.samples).toEqual(recording.samples);
    expect(received!.samples.buffer).not.toBe(recording.samples.buffer);
  });
  it("sem Worker, ou com ele quebrado no meio, mede na própria página", async () => {
    const direct = vi.fn(() => answer);
    expect(await new Listener(() => { throw new Error("bloqueado"); }, direct).hear(job)).toEqual(answer);
    const { workers, create } = fake((worker) => worker.onerror?.({} as ErrorEvent));
    expect(await new Listener(create, direct).hear(job)).toEqual(answer);
    expect(direct).toHaveBeenCalledTimes(2);
    expect(workers[0]!.closed).toBe(true);
  });
  it("erro do detector chega a quem pediu, sem medir de novo", async () => {
    const direct = vi.fn(() => answer);
    const { create } = fake((worker, { id }) => reply(worker, { id, error: "gravação inválida" }));
    await expect(new Listener(create, direct).hear(job)).rejects.toThrow("gravação inválida");
    expect(direct).not.toHaveBeenCalled();
  });
  it("um Worker travado é encerrado, e o próximo pedido abre outro", async () => {
    vi.useFakeTimers();
    let stuck = true;
    const { workers, create } = fake((worker, { id }) => { if (!stuck) reply(worker, { id, heard: answer }); });
    const listener = new Listener(create, () => answer);
    const first = expect(listener.hear(job)).rejects.toThrow("não respondeu");
    await vi.advanceTimersByTimeAsync(41_000);
    await first;
    expect(workers[0]!.closed).toBe(true);
    stuck = false;
    expect(await listener.hear(job)).toEqual(answer);
    expect(workers).toHaveLength(2);
  });
  it("cancelar para a conta, e o próximo canto não espera por ela", async () => {
    let busy = true;
    const { workers, create } = fake((worker, { id }) => { if (!busy) reply(worker, { id, heard: answer }); });
    const listener = new Listener(create, () => answer);
    const first = expect(listener.hear(job)).rejects.toBeInstanceOf(Cancelled);
    listener.cancel();
    await first;
    expect(workers.map((worker) => worker.closed)).toEqual([true, false]);
    busy = false;
    expect(await listener.hear(job)).toEqual(answer);
  });
  it("o que foi ouvido durante o canto não vai de novo no fim", async () => {
    const { messages, create } = fake((worker, { id }) => reply(worker, { id, heard: answer }));
    const listener = new Listener(create, () => { throw new Error("não devia medir aqui"); });
    const following = listener.follow(48_000, true)!;
    following.push(Float32Array.of(0.1, 0.2));
    expect(await listener.hear(job, following)).toEqual(answer);
    expect(messages.map((m) => m.type)).toEqual(["follow", "sound", "hear"]);
    expect(messages[2]).toMatchObject({ followed: true, job: { recording: { samples: Float32Array.of(0.3) } } });
  });
  it("se o canto ao vivo se perdeu ou não serve mais, a gravação inteira é ouvida", async () => {
    const { messages, create } = fake((worker, { id, followed }) => reply(worker, followed ? { id, error: "se perdeu" } : { id, heard: answer }));
    const listener = new Listener(create, () => { throw new Error("não devia medir aqui"); });
    expect(await listener.hear(job, listener.follow(48_000, true))).toEqual(answer);
    expect(messages.map((m) => m.type)).toEqual(["follow", "hear", "hear"]);
    for (const other of [{ ...job, denoise: false }, { ...job, mode: "batida" as const }]) await listener.hear(other, listener.follow(48_000, true));
    expect(messages.slice(3).map((m) => m.type === "hear" && m.followed)).toEqual([false, false, false, false]);
    expect((messages.at(-1) as Asked).job.recording.samples).toHaveLength(3);
    expect(new Listener(() => { throw new Error("bloqueado"); }).follow(48_000, true)).toBeNull();
  });
});
