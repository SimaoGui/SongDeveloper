import { isAudible, loopBeats, phraseBars, repeatPhrase, type Capture, type Part, type Song, type TurnResponse } from "@songdev/core";
import { LIVE_FRAME_SIZE, livePitch, type Recording } from "@songdev/listen";
import { create } from "zustand";
import { errorText } from "../api/client.ts";
import { fitToLoop, listen, type Fit, type Heard, type SingMode } from "../mic/analyse.ts";
import { SlidingWindow } from "../mic/blocks.ts";
import type { Microphone, Take } from "../mic/microphone.ts";
import { rms, speechAudio } from "../mic/speech.ts";
import { voiceTrace } from "../mic/trace.ts";
import { currentEngine, openMicrophone, restMicrophone, studioEngine, voiceDelay } from "./audio.ts";
import { hasKey } from "../ui/instruments.ts";
import { useSettings } from "./settings.ts";
import { askTurn, showNotice, dismissNotice, useStudio, type Ask } from "./studio.ts";

export type MicStep = "idle" | "opening-speech" | "opening-song" | "talking" | "counting" | "singing" | "analysing";

/** Um canto gravado e já medido, à espera de um nome. */
export interface SungTake { recording: Recording; heard: Heard; fit: Fit; capture: Capture }

interface VoiceState {
  step: MicStep;
  /** A fala ficou ligada sem segurar o botão. */
  locked: boolean;
  take: SungTake | null;
  /** Pedido que ficou esperando o canto ("quero um teclado assim"). */
  request: Ask | null;
}
export const useVoice = create<VoiceState>(() => ({ step: "idle", locked: false, take: null, request: null }));
const set = useVoice.setState;
const get = useVoice.getState;

const COUNT_IN_BEATS = 4;
/** Guarda um pouco antes do tempo 0, porque muita gente entra adiantada. */
const EARLY_SECONDS = 0.15;
const TAP_MS = 350;
const MAX_SECONDS = 60;
const PREVIEW_ID = "previa-do-canto";

export const isEmptyCapture = (c: Capture): boolean => c.notes.length + c.hits.length === 0;
const hasDrums = (song: Song) => song.parts.some((p) => p.hits.length > 0 && isAudible(p, song));

// ---------- Falar ----------

let speech: { take: Take; from: number; stopListening: () => void; limit: ReturnType<typeof setTimeout> } | null = null;
let press: { at: number; released: boolean } | null = null;

export async function pressTalk(): Promise<void> {
  if (get().step !== "idle" || useStudio.getState().thinking) return;
  press = { at: performance.now(), released: false };
  const mine = press;
  dismissNotice();
  set({ step: "opening-speech", locked: false });
  try {
    const mic = await openMicrophone();
    if (get().step !== "opening-speech") { restMicrophone(); return; }
    currentEngine()?.duck("speaking");
    voiceTrace.level = 0;
    speech = {
      take: mic.record(), from: mic.ctx.currentTime - 0.25, stopListening: mic.onBlock((block) => voiceTrace.hear(rms(block.samples))),
      limit: setTimeout(() => void finishTalking(), MAX_SECONDS * 1000),
    };
    // O aviso de permissão rouba o clique: quem já soltou o botão segue falando sem segurar.
    set({ step: "talking", locked: mine.released });
  } catch (error) { fail(error); }
}

export function releaseTalk(): void {
  if (!press) return;
  const held = performance.now() - press.at;
  press.released = true;
  if (get().step !== "talking" || get().locked) return;
  if (held < TAP_MS) set({ locked: true });
  else void finishTalking();
}

export async function finishTalking(): Promise<void> {
  const current = speech;
  if (!current || get().step !== "talking") return;
  speech = null;
  clearTimeout(current.limit);
  current.stopListening();
  const { mic } = current.take;
  set({ step: "analysing", locked: false });
  const recording = await current.take.finish(current.from, mic.ctx.currentTime + mic.inputLatency + 0.03);
  currentEngine()?.duck("none");
  restMicrophone();
  if (rms(recording.samples) < 0.0008) {
    set({ step: "idle" });
    showNotice("Não ouvi nada. Confira se o microfone certo está escolhido e fale de novo.");
    return;
  }
  const audio = await speechAudio(recording);
  set({ step: "idle" });
  await ask({ audio });
}

// ---------- Cantar ----------

interface Singing { mic: Microphone; take: Take; wasPlaying: boolean; startedAt: number; stopListening: () => void; limit: ReturnType<typeof setTimeout> }
let singing: Singing | null = null;

export async function startSinging(): Promise<void> {
  if (get().step !== "idle") return;
  discardTake();
  dismissNotice();
  voiceTrace.clear();
  set({ step: "opening-song" });
  try {
    const engine = studioEngine();
    const mic = await openMicrophone();
    if (get().step !== "opening-song") { restMicrophone(); return; }
    const wasPlaying = engine.playing;
    engine.guide = !hasDrums(useStudio.getState().song);
    engine.duck("singing");
    if (!wasPlaying) await engine.play({ countIn: COUNT_IN_BEATS });
    singing = {
      mic, wasPlaying, take: mic.record(), startedAt: mic.ctx.currentTime, stopListening: followVoice(mic),
      limit: setTimeout(() => void finishSinging(), MAX_SECONDS * 1000),
    };
    set({ step: wasPlaying ? "singing" : "counting" });
  } catch (error) { fail(error); }
}

/** Mede a altura a cada bloco e marca onde ela caiu no loop. */
function followVoice(mic: Microphone): () => void {
  const engine = studioEngine();
  const window = new SlidingWindow(LIVE_FRAME_SIZE);
  const { sampleRate } = mic.ctx;
  return mic.onBlock((block) => {
    const position = engine.scheduledPositionAt((block.frame + block.samples.length - LIVE_FRAME_SIZE / 2) / sampleRate - voiceDelay(engine, mic));
    if (get().step === "counting" && (engine.position()?.beat ?? -1) >= 0) set({ step: "singing" });
    const frame = window.push(block.samples);
    if (!frame || !position || position.beat < 0) return;
    let heard: { hz: number | null; rms: number };
    try { heard = livePitch(frame, sampleRate); } catch { heard = { hz: null, rms: rms(block.samples) }; }
    voiceTrace.push(position.beat, position.pass, heard.hz, heard.rms);
  });
}

/** Desliga o que a gravação ligou. Devolve null se ninguém estava cantando. */
function endSinging(): Singing | null {
  const current = singing;
  singing = null;
  if (!current) return null;
  clearTimeout(current.limit);
  current.stopListening();
  const engine = studioEngine();
  engine.guide = false;
  engine.duck("none");
  restMicrophone();
  return current;
}

export async function finishSinging(): Promise<void> {
  if (get().step === "counting") { cancelVoice(); return; }
  if (get().step !== "singing" || !singing) return;
  const { mic, take, wasPlaying, startedAt } = singing;
  const engine = studioEngine();
  const delay = voiceDelay(engine, mic);
  const from = wasPlaying ? startedAt : engine.timeOf(0)! + delay - EARLY_SECONDS;
  const until = mic.ctx.currentTime + mic.inputLatency;
  const startBeat = engine.scheduledPositionAt(from - delay)?.beat ?? 0;
  set({ step: "analysing" });
  endSinging();
  if (!wasPlaying) { engine.pause(); engine.rewind(); }
  const recording = await take.finish(from, until);
  await afterPaint();
  const { song } = useStudio.getState();
  const { singMode, strength } = useSettings.getState();
  const fit: Fit = {
    bpm: song.bpm, loopBeats: loopBeats(song), startBeat, strength, fromFirst: false,
    // Sem tom escolhido, é o canto que vai decidir o tom; forçar um mudaria a melodia.
    key: hasKey(song) ? song.key : null,
  };
  const measured = measure(recording, singMode, fit);
  set({ step: "idle", take: measured });
  if (!measured || isEmptyCapture(measured.capture)) return;
  const { request } = get();
  if (request) await ask(request);
  else playTake();
}

function measure(recording: Recording, mode: SingMode, fit: Fit): SungTake | null {
  try {
    const heard = listen(recording, mode, useSettings.getState().drumProfile ?? undefined);
    return { recording, heard, fit, capture: fitToLoop(heard, fit) };
  } catch (error) {
    console.warn("detector", error);
    showNotice("Não consegui transformar esse canto em notas. Cante de novo ou escreva o que você quer.");
    return null;
  }
}

const afterPaint = () => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done)));

// ---------- Conferir o que foi cantado ----------

/** Muda o encaixe sem gravar de novo. */
export function refit(change: Partial<Fit>): void {
  const { take } = get();
  if (!take) return;
  const fit = { ...take.fit, ...change };
  if (change.strength !== undefined) useSettings.setState({ strength: change.strength });
  set({ take: { ...take, fit, capture: fitToLoop(take.heard, fit) } });
  playTake();
}

/** Ouve a mesma gravação como melodia ou como batida. */
export function remeasure(mode: SingMode): void {
  useSettings.setState({ singMode: mode });
  const { take } = get();
  if (!take || take.heard.mode === mode) return;
  set({ take: measure(take.recording, mode, take.fit) ?? take });
  playTake();
}

export function playTake(): void {
  const { take } = get();
  const engine = currentEngine();
  if (!take || !engine) return;
  const drums = take.heard.mode === "batida";
  const { notes, hits } = take.capture;
  const { loopBeats: total } = take.fit;
  const part: Part = {
    id: PREVIEW_ID, name: "prévia", instrument: drums ? "drum_kit" : "electric_piano", source: drums ? "boca" : "canto",
    volumeDb: -3, muted: false, solo: false, darkness: 0, reverb: 0.15, echo: 0,
    // A frase se repete até encher o loop, como vai ficar depois de entrar na música.
    notes: repeatPhrase(notes, phraseBars(notes, total), total), hits: repeatPhrase(hits, phraseBars(hits, total), total),
  };
  engine.setPreview(isEmptyCapture(take.capture) ? null : part);
  if (!isEmptyCapture(take.capture)) void engine.play({ from: 0 });
}

/** Quando o canto virou parte da música, a prévia segue soando até a parte entrar na próxima volta. */
export function discardTake(accepted = false): void {
  if (!get().take) return;
  const engine = currentEngine();
  if (accepted) engine?.retirePreview(); else engine?.setPreview(null);
  voiceTrace.clear();
  set({ take: null });
}

// ---------- Pedir ----------

const usedCapture = ({ actions }: TurnResponse) =>
  actions.some((a) => a.ok && (a.args as { events_from?: string } | null)?.events_from === "captured");

/** Toda conversa passa por aqui: escrita, falada, com ou sem canto. */
export async function ask(request: Ask): Promise<boolean> {
  const { take } = get();
  const capture = take && !isEmptyCapture(take.capture) ? take.capture : undefined;
  const response = await askTurn(request, capture);
  if (!response) return false;
  if (response.needsCapture) {
    set({ request });
    if (request.text && /bateria|batida|batuque|percuss/i.test(request.text)) useSettings.setState({ singMode: "batida" });
  } else set({ request: null });
  if (capture && usedCapture(response)) discardTake(true);
  return true;
}

export const forgetRequest = (): void => set({ request: null });

export function cancelVoice(): void {
  if (speech) { clearTimeout(speech.limit); speech.stopListening(); speech.take.cancel(); speech = null; currentEngine()?.duck("none"); restMicrophone(); }
  const sung = endSinging();
  if (sung) { sung.take.cancel(); voiceTrace.clear(); if (!sung.wasPlaying) { studioEngine().pause(); studioEngine().rewind(); } }
  if (get().step !== "analysing") set({ step: "idle", locked: false });
}

function fail(error: unknown): void {
  speech = null;
  endSinging();
  currentEngine()?.duck("none");
  set({ step: "idle", locked: false });
  showNotice(errorText(error));
}
