import { emptySong } from "@songdev/core";
import { trainDrumProfile, type Recording } from "@songdev/listen";
import type { Sample } from "@songdev/phase0";
import { create } from "zustand";
import { api, errorText } from "../api/client.ts";
import { Engine } from "../audio/engine.ts";
import { encodePcm16, toBase64 } from "../audio/wav.ts";
import type { Microphone, Take } from "../mic/microphone.ts";
import { rms } from "../mic/speech.ts";
import { audioContext, openMicrophone, restMicrophone, voiceDelay } from "../state/audio.ts";
import { saveDrumExamples } from "../state/settings.ts";
import { isGuided, nextMissing, referenceSong, totalBeats, type Guided } from "./script.ts";

export type RecorderStep = "loading" | "ready" | "listening" | "opening" | "counting" | "recording" | "review" | "saving";

interface RecorderState {
  step: RecorderStep;
  samples: readonly Sample[];
  current: Sample | null;
  recorded: ReadonlySet<string>;
  recording: Recording | null;
  playingBack: boolean;
  /** Cliques durante a gravação. Com caixas de som, eles vazam para o microfone. */
  clicks: boolean;
  problem: string | null;
}
export const useRecorder = create<RecorderState>(() => ({
  step: "loading", samples: [], current: null, recorded: new Set(), recording: null, playingBack: false, clicks: true, problem: null,
}));
const set = useRecorder.setState;
const get = useRecorder.getState;

const COUNT_IN = 4;
const TAIL_SECONDS = 0.7;
const MAX_SECONDS = 45;

let engine: Engine | null = null;
const guide = () => (engine ??= new Engine(audioContext(), emptySong()));
export const guideEngine = (): Engine | null => engine;
let take: { take: Take; mic: Microphone; from: number; unlisten: () => void; limit: ReturnType<typeof setTimeout> | undefined } | null = null;
let playback: AudioBufferSourceNode | null = null;
/** Volume de entrada, lido a cada quadro pela tela. */
export const inputLevel = { value: 0 };

export async function openRecordings(samples: readonly Sample[]): Promise<void> {
  set({ step: "loading", samples, problem: null });
  try {
    const recorded = new Set((await api.samples()).recorded);
    set({ recorded, step: "ready", current: get().current ?? nextMissing(samples, recorded, null) ?? samples[0] ?? null });
  } catch (error) { set({ step: "ready", current: get().current ?? samples[0] ?? null, problem: errorText(error) }); }
}

function stopAll(): void {
  playback?.stop();
  playback = null;
  if (take) { clearTimeout(take.limit); take.unlisten(); take.take.cancel(); take = null; restMicrophone(); }
  inputLevel.value = 0;
  engine?.pause();
  engine?.rewind();
}

export function closeRecordings(): void {
  stopAll();
  engine?.dispose();
  engine = null;
  set({ step: "ready", recording: null, playingBack: false, problem: null });
}

export function choose(sample: Sample): void {
  if (get().step === "saving") return;
  stopAll();
  set({ current: sample, step: "ready", recording: null, playingBack: false, problem: null });
}

export async function listenReference(sample: Guided): Promise<void> {
  stopAll();
  const e = guide();
  e.setSong(referenceSong(sample, true));
  e.metronome = true;
  set({ step: "listening", playingBack: false, problem: null });
  await e.play({ countIn: COUNT_IN, until: totalBeats(sample), onEnd: () => { if (get().step === "listening") set({ step: get().recording ? "review" : "ready" }); } });
}
export function stopListening(): void { stopAll(); set({ step: get().recording ? "review" : "ready" }); }

export async function startRecording(): Promise<void> {
  const sample = get().current;
  if (!sample) return;
  stopAll();
  set({ step: "opening", recording: null, playingBack: false, problem: null });
  try {
    const mic = await openMicrophone();
    if (get().step !== "opening" || get().current !== sample) { restMicrophone(); return; }
    let from = mic.ctx.currentTime;
    if (isGuided(sample)) {
      const e = guide();
      e.setSong(referenceSong(sample, false));
      e.metronome = get().clicks;
      const beats = totalBeats(sample);
      await e.play({ countIn: COUNT_IN, until: beats, onEnd: () => void finishRecording() });
      // A primeira amostra é o tempo 0 como a pessoa o ouviu, com todos os atrasos descontados.
      from = e.timeOf(0)! + voiceDelay(e, mic);
    }
    const unlisten = mic.onBlock((block) => {
      inputLevel.value = Math.max(rms(block.samples), inputLevel.value * 0.85);
      if (get().step === "counting" && mic.ctx.currentTime >= from) set({ step: "recording" });
    });
    const limit = isGuided(sample) ? undefined : setTimeout(() => void finishRecording(), MAX_SECONDS * 1000);
    take = { take: mic.record(), mic, from, unlisten, limit };
    set({ step: isGuided(sample) ? "counting" : "recording" });
  } catch (error) {
    stopAll();
    set({ step: "ready", problem: errorText(error) });
  }
}

export async function finishRecording(): Promise<void> {
  const current = take;
  if (!current) return;
  take = null;
  clearTimeout(current.limit);
  const guided = get().current !== null && isGuided(get().current!);
  const until = current.mic.ctx.currentTime + (guided ? TAIL_SECONDS : 0.1) + current.mic.inputLatency;
  const recording = await current.take.finish(current.from, until);
  current.unlisten();
  inputLevel.value = 0;
  restMicrophone();
  engine?.pause();
  engine?.rewind();
  const quiet = rms(recording.samples) < 0.0015;
  set({ step: "review", recording, problem: quiet ? "Quase não se ouve nada nesta gravação. Confira o microfone e grave de novo." : null });
}

export function cancelRecording(): void { stopAll(); set({ step: "ready", recording: null }); }

export function togglePlayback(): void {
  if (playback) { playback.stop(); return; }
  const { recording } = get();
  if (!recording || recording.samples.length === 0) return;
  const ctx = audioContext();
  const buffer = new AudioBuffer({ length: recording.samples.length, sampleRate: recording.sampleRate, numberOfChannels: 1 });
  buffer.copyToChannel(new Float32Array(recording.samples), 0);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.onended = () => { if (playback === source) playback = null; set({ playingBack: false }); };
  source.start();
  playback = source;
  set({ playingBack: true });
}

export async function saveRecording(): Promise<void> {
  const { current, recording, samples } = get();
  if (!current || !recording) return;
  playback?.stop();
  set({ step: "saving", problem: null });
  try {
    await api.saveSample(current.id, toBase64(encodePcm16([recording.samples], recording.sampleRate)));
    if (current.kind === "calibracao") learnDrum(current.drum, recording);
    const recorded = new Set([...get().recorded, current.id]);
    set({ recorded, recording: null, step: "ready", current: nextMissing(samples, recorded, current.id) ?? current });
  } catch (error) { set({ step: "review", problem: errorText(error) }); }
}

/** Os sons desta pessoa passam a valer também no botão Cantar, no modo Batida. */
function learnDrum(drum: Extract<Sample, { kind: "calibracao" }>["drum"], recording: Recording): void {
  try { saveDrumExamples(drum, trainDrumProfile([{ drum, recording }])); }
  catch (error) { console.warn("calibração da batida", error); }
}
