import { emptySong } from "@songdev/core";
import { trainDrumProfile, type Recording } from "@songdev/listen";
import type { Sample } from "@songdev/phase0";
import { create } from "zustand";
import { api, errorText } from "../api/client.ts";
import { Engine } from "../audio/engine.ts";
import { encodePcm16, toBase64 } from "../audio/wav.ts";
import type { Microphone, Take } from "../mic/microphone.ts";
import { rms } from "../mic/speech.ts";
import { MicError } from "../mic/errors.ts";
import { audioContext, openMicrophone, restMicrophone, voiceDelay, whenMicrophoneIsLost } from "../state/audio.ts";
import { saveDrumExamples, useSettings } from "../state/settings.ts";
import { confirmFirst } from "../ui/Confirm.tsx";
import { isGuided, nextMissing, referenceSong, totalBeats, type Guided } from "./script.ts";

export type RecorderStep = "loading" | "ready" | "listening" | "opening" | "counting" | "recording" | "review" | "saving";

interface RecorderState {
  step: RecorderStep;
  samples: readonly Sample[];
  current: Sample | null;
  recorded: ReadonlySet<string>;
  /** Referências que a pessoa já ouviu nesta visita. */
  heard: ReadonlySet<string>;
  recording: Recording | null;
  playingBack: boolean;
  problem: string | null;
}
export const useRecorder = create<RecorderState>(() => ({
  step: "loading", samples: [], current: null, recorded: new Set(), heard: new Set(), recording: null, playingBack: false, problem: null,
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

const RETRY_MS = 2500;
/** Cada visita à tela é uma vez nova; o que ainda vinha da anterior desiste. */
let visit = 0;
let attempt = 0;
let saving: Promise<void> | null = null;

/** Sem a lista do servidor não dá para saber o que já existe, e gravar poderia apagar. Por isso insiste até ela chegar. */
export async function openRecordings(samples: readonly Sample[]): Promise<void> {
  const mine = ++visit;
  set({ step: "loading", samples, problem: null });
  await saving;
  while (mine === visit) {
    try {
      const recorded = new Set((await api.samples()).recorded);
      if (mine !== visit) return;
      // Uma gravação que ficou sem salvar continua à espera.
      set({ recorded, problem: null, step: get().recording ? "review" : "ready", current: get().current ?? nextMissing(samples, recorded, null) ?? samples[0] ?? null });
      return;
    } catch (error) {
      if (mine === visit) set({ problem: errorText(error) });
      await new Promise((done) => setTimeout(done, RETRY_MS));
    }
  }
}

function stopAll(): void {
  attempt++;
  playback?.stop();
  playback = null;
  if (take) { clearTimeout(take.limit); take.unlisten(); take.take.cancel(); take = null; restMicrophone(); }
  inputLevel.value = 0;
  engine?.pause();
  engine?.rewind();
}

export function closeRecordings(): void {
  visit++;
  stopAll();
  engine?.dispose();
  engine = null;
  if (get().step !== "saving") set({ step: "loading", playingBack: false, problem: null });
}

export async function choose(sample: Sample): Promise<void> {
  const { step, current, recording } = get();
  if (step === "saving" || step === "loading" || (sample === current && recording)) return;
  if (recording && !(await confirmFirst("A gravação que você acabou de fazer ainda não foi salva. Trocar de frase joga ela fora.", "Jogar fora"))) return;
  stopAll();
  set({ current: sample, step: "ready", recording: null, playingBack: false, problem: null });
}

export async function listenReference(sample: Guided): Promise<void> {
  stopAll();
  const e = guide();
  e.setSong(referenceSong(sample, true));
  e.metronome = true;
  set({ step: "listening", playingBack: false, problem: null });
  await e.play({ countIn: COUNT_IN, until: totalBeats(sample), onEnd: () => { if (get().step === "listening") stopListening(); } });
}
export function stopListening(): void {
  stopAll();
  const { current, heard, recording } = get();
  set({ step: recording ? "review" : "ready", heard: current ? new Set([...heard, current.id]) : heard });
}

export async function startRecording(): Promise<void> {
  const { current: sample, step } = get();
  if (!sample || (step !== "ready" && step !== "review" && step !== "listening")) return;
  stopAll();
  const mine = attempt;
  set({ step: "opening", recording: null, playingBack: false, problem: null });
  try {
    const mic = await openMicrophone();
    if (mine !== attempt) { restMicrophone(); return; }
    let from = mic.ctx.currentTime;
    if (isGuided(sample)) {
      const e = guide();
      e.setSong(referenceSong(sample, false));
      e.metronome = useSettings.getState().headphones;
      const beats = totalBeats(sample);
      await e.play({ countIn: COUNT_IN, until: beats, onEnd: () => void finishRecording() });
      if (mine !== attempt) return;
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
    if (mine !== attempt) return;
    stopAll();
    set({ step: "ready", problem: errorText(error) });
  }
}

export async function finishRecording(): Promise<void> {
  const current = take;
  if (!current) return;
  take = null;
  clearTimeout(current.limit);
  const mine = attempt;
  const guided = get().current !== null && isGuided(get().current!);
  const until = current.mic.ctx.currentTime + (guided ? TAIL_SECONDS : 0.1) + current.mic.inputLatency;
  const recording = await current.take.finish(current.from, until);
  current.unlisten();
  inputLevel.value = 0;
  restMicrophone();
  if (mine !== attempt) return;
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
  const { current, recording, recorded, step } = get();
  if (!current || !recording || step !== "review") return;
  if (recorded.has(current.id) && !(await confirmFirst("Já existe uma gravação salva desta. Ao salvar esta, a antiga é apagada.", "Trocar pela nova"))) return;
  if (get().recording !== recording) return;
  playback?.stop();
  set({ step: "saving", problem: null });
  saving = send(current, recording);
  await saving;
  saving = null;
}

async function send(sample: Sample, recording: Recording): Promise<void> {
  try {
    const list = await api.saveSample(sample.id, toBase64(encodePcm16([recording.samples], recording.sampleRate)));
    if (sample.kind === "calibracao") learnDrum(sample.drum, recording);
    const recorded = new Set(list.recorded);
    set({ recorded, recording: null, step: "ready", current: nextMissing(get().samples, recorded, sample.id) ?? sample });
  } catch (error) { set({ step: "review", problem: errorText(error) }); }
}

// Fechar ou recarregar a página com uma gravação sem salvar: o navegador pergunta antes.
const holdPage = (event: BeforeUnloadEvent) => event.preventDefault();
useRecorder.subscribe(({ recording }, before) => {
  if ((recording === null) === (before.recording === null)) return;
  if (recording) addEventListener("beforeunload", holdPage); else removeEventListener("beforeunload", holdPage);
});

whenMicrophoneIsLost(() => {
  if (!take) return;
  stopAll();
  set({ step: "ready", problem: new MicError("missing").message });
});

/** Os sons desta pessoa passam a valer também no botão Cantar, no modo Batida. */
function learnDrum(drum: Extract<Sample, { kind: "calibracao" }>["drum"], recording: Recording): void {
  try { saveDrumExamples(drum, trainDrumProfile([{ drum, recording }])); }
  catch (error) { console.warn("calibração da batida", error); }
}
