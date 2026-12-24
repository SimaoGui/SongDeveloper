import { isAudible, loopBeats, secondsToBeats, type Song } from "@songdev/core";
import { LIVE_FRAME_SIZE, livePitch, type Rnnoise } from "@songdev/listen";
import { errorText } from "../api/client.ts";
import type { Engine } from "../audio/engine.ts";
import { Sequence, SlidingWindow } from "../mic/blocks.ts";
import { MicError } from "../mic/errors.ts";
import { liveBeat } from "../mic/live.ts";
import { listener, type Following } from "../mic/listener.ts";
import type { Microphone, Take } from "../mic/microphone.ts";
import { LiveCleaner, loadRnnoise, rawBlock } from "../mic/noise.ts";
import { joinSpeech, rms, speechAudio, spokenAudio } from "../mic/speech.ts";
import { voiceTrace } from "../mic/trace.ts";
import { currentEngine, openMicrophone, restMicrophone, studioEngine, voiceDelay, wakeAudio, whenMicrophoneIsLost } from "./audio.ts";
import { ask } from "./request.ts";
import { useSettings } from "./settings.ts";
import { commandsDone, dismissNotice, needsKey, showNotice, useStudio, type Ask } from "./studio.ts";
import { hearTake, hushTake, measure, previewTake, waitingRequest } from "./take.ts";
import { isTurn, nextTurn, useVoice, type SungTake } from "./voice-state.ts";

const set = useVoice.setState;
const get = useVoice.getState;

const COUNT_IN_BEATS = 4;
const TAP_MS = 350;
const MAX_SECONDS = 60;

const NO_KEY = "Para entender a fala, falta a chave do Gemini: ponha GEMINI_API_KEY no arquivo .env e reinicie o servidor. Sem ela dá para escrever o pedido e cantar.";
const SPOKE_WITHOUT_KEY = "Separei a sua fala do canto, mas para entender o que você pediu falta a chave do Gemini: ponha GEMINI_API_KEY no arquivo .env e reinicie o servidor. Sem ela, escreva o pedido ou escolha o instrumento aqui.";
const MUSIC_STOPPED = "A música parou no meio do canto, e sem ela não sei em que tempo cada nota caiu. Cante de novo.";

/** Com o servidor desligado, nada do que a pessoa disser ou cantar chega à música. */
const available = () => { const { thinking, status } = useStudio.getState(); return get().step === "idle" && !thinking && status === "ready"; };
/** Há bateria para dar o tempo em tudo o que vai tocar durante o canto: a seção da barra, ou a música toda se ela já toca. */
export function hasDrums(song: Song, engine: Pick<Engine, "only" | "place">, whole: boolean): boolean {
  const only = whole ? engine.only : engine.place().turn.section;
  const heard = song.sections?.filter((s) => only === null || s.id === only).map((s) => s.silent) ?? [[]];
  return heard.length > 0 && heard.every((silent) => song.parts.some((p) => p.hits.length > 0 && isAudible(p, song) && !silent.includes(p.id)));
}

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

interface Singing {
  mic: Microphone; take: Take; wasPlaying: boolean; startedAt: number; limit: ReturnType<typeof setTimeout>;
  /** O Worker ouvindo a gravação enquanto ela acontece. */
  following: Following | null;
  stopListening: () => void;
}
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
    const { denoise, singMode } = useSettings.getState();
    const [mic, rnnoise] = await Promise.all([openMicrophone(), denoise && singMode === "melodia" ? loadRnnoise() : null, commandsDone()]);
    if (!isTurn(turn)) { restMicrophone(); return; }
    // Se alguma seção acaba no meio do loop, cantar por cima da música perderia a conta das voltas.
    const wasPlaying = engine.playing && engine.steady;
    engine.guide = !hasDrums(useStudio.getState().song, engine, wasPlaying);
    engine.duck("singing");
    startedMusic = !wasPlaying;
    if (!wasPlaying) await engine.play({ countIn: COUNT_IN_BEATS, rehearse: true });
    if (!isTurn(turn)) return;
    // A contagem também é gravada: dá para falar o pedido durante ela. O que não for fala nem canto sai depois.
    const startedAt = mic.ctx.currentTime;
    const ahead = singMode === "melodia" ? hearAhead(mic, startedAt, denoise) : null;
    const stopFollowing = followVoice(mic, rnnoise);
    singing = {
      mic, wasPlaying, take: mic.record(), startedAt, following: ahead?.following ?? null, stopListening: () => { stopFollowing(); ahead?.stop(); },
      limit: setTimeout(() => void finishSinging(), MAX_SECONDS * 1000),
    };
    set({ step: wasPlaying ? "singing" : "counting" });
  } catch (error) { if (isTurn(turn)) fail(error); }
}

/** Manda o canto para o Worker enquanto ele acontece: quando a pessoa termina, quase tudo já foi medido. */
function hearAhead(mic: Microphone, from: number, denoise: boolean): { following: Following; stop: () => void } | null {
  const { sampleRate } = mic.ctx;
  const following = listener.follow(sampleRate, denoise);
  if (!following) return null;
  const sequence = new Sequence(from * sampleRate);
  const stop = mic.onBlock((block) => { const added = sequence.add(block); if (added) following.push(added); });
  return { following, stop };
}

/** Com menos chance de voz que isto, o som é ruído e não aparece como nota na tela. */
const LIVE_VOICE = 0.3;

/** Mede a altura a cada bloco e marca onde ela caiu no loop. */
function followVoice(mic: Microphone, rnnoise: Rnnoise | null): () => void {
  const engine = studioEngine();
  const window = new SlidingWindow(LIVE_FRAME_SIZE);
  const { sampleRate } = mic.ctx;
  const cleaner = rnnoise && new LiveCleaner(rnnoise, sampleRate);
  const stop = mic.onBlock((block) => {
    if (get().step === "counting" && (engine.position()?.beat ?? -1) >= 0) set({ step: "singing" });
    const sound = cleaner ? cleaner.push(block) : rawBlock(block, sampleRate);
    const frame = sound && window.push(sound.samples);
    if (!frame) return;
    const position = engine.scheduledPositionAt(sound.endSec - LIVE_FRAME_SIZE / 2 / sound.sampleRate - voiceDelay(engine, mic));
    if (!position || position.beat < 0) return;
    let heard: { hz: number | null; rms: number };
    try { heard = livePitch(frame, sound.sampleRate); } catch { heard = { hz: null, rms: rms(sound.samples) }; }
    voiceTrace.push(position.beat, position.pass, sound.voice < LIVE_VOICE ? null : heard.hz, heard.rms);
    liveBeat.hear(position.beat, position.pass, voiceTrace.level, sound.samples, sound.sampleRate);
  });
  return () => { stop(); cleaner?.close(); };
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
  const { mic, take, wasPlaying, startedAt: from, following } = singing;
  const engine = studioEngine();
  const delay = voiceDelay(engine, mic);
  const zero = engine.timeOf(0);
  if (zero === null) { cancelVoice(); showNotice(MUSIC_STOPPED); return; }
  const until = mic.ctx.currentTime + mic.inputLatency;
  const { song } = useStudio.getState();
  const startBeat = wasPlaying ? engine.scheduledPositionAt(from - delay)?.beat ?? 0 : secondsToBeats(from - delay - zero, song.bpm);
  const turn = nextTurn();
  // A fala do canto anterior sai junto com ele.
  set({ step: "analysing", take: null, picked: null, request: waitingRequest() });
  endSinging();
  startedMusic = false;
  if (!wasPlaying) { engine.pause(); engine.rewind(); }
  const recording = await take.finish(from, until);
  const measured = await measure(recording, useSettings.getState().singMode, { bpm: song.bpm, loopBeats: loopBeats(song), startBeat, fromStart: !wasPlaying }, { following });
  const spoken = measured && await spokenRequest(measured);
  if (!isTurn(turn)) return;
  // Só fala: vale como o botão Falar.
  if (spoken && !measured.heard.talk?.sung) { set({ step: "idle" }); await ask(spoken); return; }
  set({ step: "idle", take: measured, picked: null, ...(spoken ? { request: spoken } : {}) });
  // Mesmo com um pedido à espera, o canto só segue quando a pessoa confirma: antes ela ouve, corrige e escolhe a versão.
  hearTake();
}

/** O que a pessoa pediu falando, na mesma gravação do canto, junto com o que já esperava por ele. Sem a chave do Gemini a fala não serve, e um aviso explica. */
async function spokenRequest({ heard: { talk }, recording, waiting }: SungTake): Promise<Ask | null> {
  if (!talk) return null;
  if (needsKey()) { showNotice(SPOKE_WITHOUT_KEY); return null; }
  try {
    const audio = await spokenAudio(recording, talk.spoken);
    return waiting ? { ...waiting, audio: waiting.audio ? joinSpeech(waiting.audio, audio) : audio } : { audio };
  } catch (error) { showNotice(errorText(error)); return null; }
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
