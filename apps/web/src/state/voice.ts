import { isAudible, loopBeats, secondsToBeats, type Song } from "@songdev/core";
import { LIVE_FRAME_SIZE, livePitch } from "@songdev/listen";
import { errorText } from "../api/client.ts";
import { SlidingWindow } from "../mic/blocks.ts";
import { MicError } from "../mic/errors.ts";
import { liveBeat } from "../mic/live.ts";
import { listener } from "../mic/listener.ts";
import type { Microphone, Take } from "../mic/microphone.ts";
import { rms, speechAudio } from "../mic/speech.ts";
import { voiceTrace } from "../mic/trace.ts";
import { currentEngine, openMicrophone, restMicrophone, studioEngine, voiceDelay, wakeAudio, whenMicrophoneIsLost } from "./audio.ts";
import { ask } from "./request.ts";
import { useSettings } from "./settings.ts";
import { commandsDone, dismissNotice, needsKey, showNotice, useStudio, type Ask } from "./studio.ts";
import { hearTake, hushTake, measure, previewTake, takePastLoop } from "./take.ts";
import { isEmptyCapture, isTurn, nextTurn, useVoice } from "./voice-state.ts";

const set = useVoice.setState;
const get = useVoice.getState;

const COUNT_IN_BEATS = 4;
/** Guarda um pouco antes do tempo 0, porque muita gente entra adiantada. */
const EARLY_SECONDS = 0.15;
const TAP_MS = 350;
const MAX_SECONDS = 60;

const NO_KEY = "Para entender a fala, falta a chave do Gemini: ponha GEMINI_API_KEY no arquivo .env e reinicie o servidor. Sem ela dá para escrever o pedido e cantar.";
const MUSIC_STOPPED = "A música parou no meio do canto, e sem ela não sei em que tempo cada nota caiu. Cante de novo.";

/** Com o servidor desligado, nada do que a pessoa disser ou cantar chega à música. */
const available = () => { const { thinking, status } = useStudio.getState(); return get().step === "idle" && !thinking && status === "ready"; };
const hasDrums = (song: Song) => song.parts.some((p) => p.hits.length > 0 && isAudible(p, song));

// ---------- Falar ----------

let speech: { take: Take; from: number; stopListening: () => void; limit: ReturnType<typeof setTimeout> } | null = null;
let press: { at: number; released: boolean } | null = null;

export async function pressTalk(): Promise<void> {
  if (!available()) return;
  if (needsKey()) { showNotice(NO_KEY); return; }
  press = { at: performance.now(), released: false };
  const mine = press;
  const turn = nextTurn();
  dismissNotice();
  set({ step: "opening-speech", locked: false });
  try {
    const mic = await openMicrophone();
    if (!isTurn(turn)) { restMicrophone(); return; }
    currentEngine()?.duck("speaking");
    voiceTrace.level = 0;
    speech = {
      take: mic.record(), from: mic.ctx.currentTime - 0.25, stopListening: mic.onBlock((block) => voiceTrace.hear(rms(block.samples))),
      limit: setTimeout(() => void finishTalking(), MAX_SECONDS * 1000),
    };
    // O aviso de permissão rouba o clique: quem já soltou o botão segue falando sem segurar.
    set({ step: "talking", locked: mine.released });
  } catch (error) { if (isTurn(turn)) fail(error); }
}

export function releaseTalk(): void {
  if (!press || get().step === "idle") return;
  // Na tela de toque, o navegador só libera o som quando o dedo sai.
  wakeAudio();
  const held = performance.now() - press.at;
  press.released = true;
  if (get().step !== "talking" || get().locked) return;
  if (held < TAP_MS) set({ locked: true });
  else void finishTalking();
}

export async function finishTalking(): Promise<void> {
  const current = speech;
  if (!current || get().step !== "talking") return;
  const turn = nextTurn();
  speech = null;
  clearTimeout(current.limit);
  current.stopListening();
  const { mic } = current.take;
  set({ step: "sending", locked: false });
  const recording = await current.take.finish(current.from, mic.ctx.currentTime + mic.inputLatency + 0.03);
  currentEngine()?.duck("none");
  restMicrophone();
  if (!isTurn(turn)) return;
  if (rms(recording.samples) < 0.0008) {
    set({ step: "idle" });
    showNotice("Não ouvi nada. Confira se o microfone certo está escolhido e fale de novo.");
    return;
  }
  let audio: Ask["audio"];
  try { audio = await speechAudio(recording); }
  catch (error) { if (isTurn(turn)) fail(error); return; }
  if (!isTurn(turn)) return;
  set({ step: "idle" });
  await ask({ audio });
}

// ---------- Cantar ----------

interface Singing { mic: Microphone; take: Take; wasPlaying: boolean; startedAt: number; stopListening: () => void; limit: ReturnType<typeof setTimeout> }
let singing: Singing | null = null;
/** A música foi ligada pelo próprio Cantar, só para dar o tempo. */
let startedMusic = false;

export async function startSinging(): Promise<void> {
  if (!available()) return;
  const turn = nextTurn();
  // O canto anterior só se perde quando o novo termina: cancelar traz ele de volta.
  hushTake();
  dismissNotice();
  voiceTrace.clear();
  liveBeat.clear();
  set({ step: "opening-song" });
  try {
    const engine = studioEngine();
    listener.warm();
    // Um andamento recém-digitado precisa valer antes da contagem, e não no meio dela.
    const [mic] = await Promise.all([openMicrophone(), commandsDone()]);
    if (!isTurn(turn)) { restMicrophone(); return; }
    const wasPlaying = engine.playing;
    engine.guide = !hasDrums(useStudio.getState().song);
    engine.duck("singing");
    startedMusic = !wasPlaying;
    if (!wasPlaying) await engine.play({ countIn: COUNT_IN_BEATS });
    if (!isTurn(turn)) return;
    singing = {
      mic, wasPlaying, take: mic.record(), startedAt: mic.ctx.currentTime, stopListening: followVoice(mic),
      limit: setTimeout(() => void finishSinging(), MAX_SECONDS * 1000),
    };
    set({ step: wasPlaying ? "singing" : "counting" });
  } catch (error) { if (isTurn(turn)) fail(error); }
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
    liveBeat.hear(position.beat, position.pass, voiceTrace.level, block.samples, sampleRate);
  });
}

/** Desliga o que a gravação ligou. */
function endSinging(): Singing | null {
  const current = singing;
  singing = null;
  const engine = currentEngine();
  if (engine) { engine.guide = false; engine.duck("none"); }
  if (!current) return null;
  clearTimeout(current.limit);
  current.stopListening();
  restMicrophone();
  return current;
}

export async function finishSinging(): Promise<void> {
  if (get().step === "counting") { cancelVoice(); return; }
  if (get().step !== "singing" || !singing) return;
  const { mic, take, wasPlaying, startedAt } = singing;
  const engine = studioEngine();
  const delay = voiceDelay(engine, mic);
  const zero = engine.timeOf(0);
  if (zero === null) { cancelVoice(); showNotice(MUSIC_STOPPED); return; }
  const from = wasPlaying ? startedAt : zero + delay - EARLY_SECONDS;
  const until = mic.ctx.currentTime + mic.inputLatency;
  const { song } = useStudio.getState();
  const startBeat = wasPlaying ? engine.scheduledPositionAt(from - delay)?.beat ?? 0 : -secondsToBeats(EARLY_SECONDS, song.bpm);
  const turn = nextTurn();
  set({ step: "analysing", take: null, picked: null });
  endSinging();
  startedMusic = false;
  if (!wasPlaying) { engine.pause(); engine.rewind(); }
  const recording = await take.finish(from, until);
  const measured = await measure(recording, useSettings.getState().singMode, { bpm: song.bpm, loopBeats: loopBeats(song), startBeat, fromStart: !wasPlaying });
  if (!isTurn(turn)) return;
  set({ step: "idle", take: measured, picked: null });
  if (!measured || isEmptyCapture(measured.capture)) return;
  const { request } = get();
  // Se sobrou canto para fora do loop, a pessoa decide antes de o pedido seguir.
  if (request && !takePastLoop(measured)?.bars) await ask(request);
  else hearTake();
}

// ---------- Cancelar ----------

export function cancelVoice(): void {
  const { step } = get();
  // A medida do atraso termina sozinha em três segundos.
  if (step === "idle" || step === "measuring") return;
  nextTurn();
  if (speech) { clearTimeout(speech.limit); speech.stopListening(); speech.take.cancel(); speech = null; restMicrophone(); }
  endSinging()?.take.cancel();
  if (step === "analysing") listener.cancel();
  const wasSinging = step === "opening-song" || step === "counting" || step === "singing";
  if (startedMusic) { startedMusic = false; currentEngine()?.pause(); currentEngine()?.rewind(); }
  voiceTrace.clear();
  set({ step: "idle", locked: false });
  if (wasSinging) previewTake();
}

function fail(error: unknown): void {
  cancelVoice();
  showNotice(errorText(error));
}

whenMicrophoneIsLost(() => {
  if (!speech && !singing) return;
  cancelVoice();
  showNotice(new MicError("missing").message);
});
