import { loopBeats, midiToPitch, phraseBars, pitchToMidi, repeatPhrase, type Part, type Song } from "@songdev/core";
import type { Recording } from "@songdev/listen";
import { fitToLoop, pastLoop, suggestKey, type Fit, type SingMode } from "../mic/analyse.ts";
import { listener } from "../mic/listener.ts";
import { voiceTrace } from "../mic/trace.ts";
import { hasKey } from "../ui/instruments.ts";
import { currentEngine } from "./audio.ts";
import { useSettings } from "./settings.ts";
import { command, showNotice, useStudio } from "./studio.ts";
import { isEmptyCapture, isTurn, nextTurn, useVoice, type SungTake } from "./voice-state.ts";

const set = useVoice.setState;
const get = useVoice.getState;
const PREVIEW_ID = "previa-do-canto";

const NOT_HEARD = "Não consegui transformar esse canto em notas. Cante de novo ou escreva o que você quer.";

/**
 * Transforma a gravação em notas, já ajustadas ao tom da música. Sem tom definido, vale o que o canto sugere,
 * se ele for de confiar: em canto de verdade isso acerta mais notas. A pessoa liga e desliga em Ajustar.
 * Devolve null, com aviso, se o detector falhar.
 */
export async function measure(recording: Recording, mode: SingMode, placing: Omit<Fit, "key">): Promise<SungTake | null> {
  try {
    const heard = await listener.hear(recording, mode, useSettings.getState().drumProfile ?? undefined);
    const { song } = useStudio.getState();
    const { key, trusted } = mode === "batida" ? { key: null, trusted: false }
      : hasKey(song) ? { key: song.key, trusted: true } : suggestKey(heard, { ...placing, key: null });
    const fit: Fit = { ...placing, key: trusted ? key : null };
    return { recording, heard, fit, key, edits: new Map(), ...fitToLoop(heard, fit) };
  } catch (error) {
    console.warn("detector", error);
    showNotice(NOT_HEARD);
    return null;
  }
}

/** Põe o canto no som como uma parte provisória. A frase se repete até encher o loop, como vai ficar na música. */
function previewTake(): void {
  const { take } = get();
  if (!take) return;
  const drums = take.heard.mode === "batida";
  const { notes, hits } = take.capture;
  const { loopBeats: total } = take.fit;
  const part: Part = {
    id: PREVIEW_ID, name: "prévia", instrument: drums ? "drum_kit" : "electric_piano", source: drums ? "boca" : "canto",
    volumeDb: -3, muted: false, solo: false, darkness: 0, reverb: 0.15, echo: 0,
    notes: repeatPhrase(notes, phraseBars(notes, total), total), hits: repeatPhrase(hits, phraseBars(hits, total), total),
  };
  currentEngine()?.setPreview(isEmptyCapture(take.capture) ? null : part);
}

/** Mostra o canto como som. Com o loop já tocando, a prévia entra no ponto em que ele está, sem voltar ao começo. */
export function hearTake(): void {
  const engine = currentEngine();
  const { take } = get();
  if (!take || !engine) return;
  previewTake();
  if (!engine.playing && !isEmptyCapture(take.capture)) void engine.play({ from: 0 });
}

/** O botão Ouvir volta ao começo: quem clica quer ouvir agora, e não quando a volta chegar lá. */
export function replayTake(): void {
  const { take } = get();
  if (!take || isEmptyCapture(take.capture)) return;
  previewTake();
  void currentEngine()?.play({ from: 0 });
}

function update(take: SungTake, change: Partial<Pick<SungTake, "fit" | "edits">>): SungTake {
  const next = { ...take, ...change };
  const updated = { ...next, ...fitToLoop(next.heard, next.fit, next.edits) };
  const { picked } = get();
  set({ take: updated, picked: picked === null ? null : Math.min(picked, updated.capture.notes.length - 1) });
  return updated;
}

/** Muda o encaixe sem gravar de novo. As notas corrigidas à mão continuam corrigidas. */
export function refit(change: Partial<Fit>): void {
  const { take } = get();
  if (!take) return;
  if (change.strength !== undefined) useSettings.setState({ strength: change.strength });
  update(take, { fit: { ...take.fit, ...change } });
  hearTake();
}

/** Ouve a mesma gravação como melodia ou como batida. */
export async function remeasure(mode: SingMode): Promise<void> {
  const { take, step } = get();
  if (!take || step !== "idle" || take.heard.mode === mode) return;
  const mine = nextTurn();
  set({ step: "analysing", picked: null });
  const measured = await measure(take.recording, mode, take.fit);
  if (!isTurn(mine)) return;
  if (measured) useSettings.setState({ singMode: mode });
  set({ step: "idle", take: measured ?? take });
  hearTake();
}

// ---------- Corrigir nota por nota ----------

function hearPicked(): void {
  const { take, picked } = get();
  const note = picked === null ? undefined : take?.capture.notes[picked];
  if (note) void currentEngine()?.audition(PREVIEW_ID, pitchToMidi(note.pitch)!);
}

export function pickNote(index: number | null): void {
  if (get().step !== "idle") return;
  set({ picked: index });
  hearPicked();
}

function correct(edit: (pitch: string) => string | null): void {
  const { take, picked, step } = get();
  const note = picked === null ? undefined : take?.capture.notes[picked];
  if (!take || !note || step !== "idle") return;
  update(take, { edits: new Map(take.edits).set(take.sources[picked!]!, edit(note.pitch)) });
  previewTake();
  hearPicked();
}
export const shiftPicked = (semitones: number): void => correct((pitch) => midiToPitch(Math.min(127, Math.max(0, pitchToMidi(pitch)! + semitones))));
/** A última nota não se apaga: para isso existe o Descartar. */
export const deletePicked = (): void => { if ((get().take?.capture.notes.length ?? 0) > 1) correct(() => null); };
export function undoCorrections(): void {
  const { take } = get();
  if (!take) return;
  update(take, { edits: new Map() });
  previewTake();
}

// ---------- Tamanho do loop ----------

export const takePastLoop = (take: SungTake) => pastLoop(take.heard, take.fit);
export async function extendLoop(bars: Song["loopBars"]): Promise<void> {
  if (await command("set_song", { loop_bars: bars })) hearTake();
}
// O loop pode mudar por qualquer botão enquanto o canto espera um nome; o encaixe acompanha.
useStudio.subscribe(({ song }, before) => {
  const { take } = get();
  if (!take || song.loopBars === before.song.loopBars) return;
  update(take, { fit: { ...take.fit, loopBeats: loopBeats(song) } });
  previewTake();
});

/** Quando o canto virou parte da música, a prévia segue soando até a parte entrar na próxima volta. */
export function discardTake(accepted = false): void {
  if (!get().take) return;
  const engine = currentEngine();
  if (accepted) engine?.retirePreview(); else engine?.setPreview(null);
  // Sem nenhuma parte, só a prévia tocava.
  if (!accepted && useStudio.getState().song.parts.length === 0) { engine?.pause(); engine?.rewind(); }
  voiceTrace.clear();
  set({ take: null, picked: null });
}
