import { hasKey, INSTRUMENT_LABELS, loopBeats, midiToPitch, phraseBars, pitchToMidi, repeatPhrase, sungNotes, type InstrumentId, type Part, type Song } from "@songdev/core";
import type { Recording } from "@songdev/listen";
import { fitToLoop, pastLoop, settle, suggestKey, type Fit, type Help, type Placing, type SingMode } from "../mic/analyse.ts";
import { Cancelled, listener, type Following } from "../mic/listener.ts";
import { currentEngine } from "./audio.ts";
import { useSettings } from "./settings.ts";
import { command, pause, placeCapture, showNotice, useStudio, type Ask } from "./studio.ts";
import { isEmptyCapture, isTurn, nextTurn, useVoice, type SungTake } from "./voice-state.ts";
import { playVoice, stopVoice } from "./voice-playback.ts";

const set = useVoice.setState;
const get = useVoice.getState;
const PREVIEW_ID = "previa-do-canto";

/** O pedido que espera um canto, sem a fala que veio junto com o canto que está na tela. */
export const waitingRequest = (): Ask | null => { const { take, request } = get(); return take ? take.waiting : request; };

const NOT_HEARD = "Não consegui transformar esse canto em notas. Cante de novo ou escreva o que você quer.";

/**
 * Transforma a gravação em notas. Sem tom definido, vale o que o canto sugere. Devolve null, com aviso, se o detector falhar.
 * `following` já ouviu o começo da gravação enquanto a pessoa cantava.
 */
export async function measure(recording: Recording, mode: SingMode, placing: Placing, { following = null, join = true, split = true }: { following?: Following | null; join?: boolean; split?: boolean } = {}): Promise<SungTake | null> {
  try {
    const { song } = useStudio.getState();
    const { drumProfile, strength, help, denoise } = useSettings.getState();
    const known = hasKey(song) ? song.key : null;
    const heard = await listener.hear({ recording, mode, placing, key: known, profile: drumProfile ?? undefined, denoise, join, split }, following);
    const placed = settle(placing, heard.talk, heard.notes[0]);
    // Quem fala antes não canta a partir do tempo 1. Sem mais nada na música, a melodia é que diz onde ele fica.
    const fromFirst = placing.fromStart && heard.talk !== undefined && song.parts.length === 0;
    const fit: Fit = { ...placed, strength, help, version: 0, key: known ?? suggestKey(heard, placed, sungNotes(song)), fromFirst };
    return { recording, heard, placing, waiting: waitingRequest(), split, fit, edits: new Map(), playAs: mode === "batida" ? "drum_kit" : "electric_piano", listenTo: "notas", after: useStudio.getState().log.at(-1)?.id ?? 0, ...fitToLoop(heard, fit) };
  } catch (error) {
    if (error instanceof Cancelled) return null;
    console.warn("detector", error);
    showNotice(NOT_HEARD);
    return null;
  }
}

// ---------- Ouvir ----------

/** Põe o canto no som como uma parte provisória. A frase se repete até encher o loop, como vai ficar na música. */
export function previewTake(): void {
  const { take } = get();
  if (!take) return;
  const { notes, hits } = take.capture;
  const { loopBeats: total } = take.fit;
  const part: Part = {
    id: PREVIEW_ID, name: "prévia", instrument: take.playAs, source: take.heard.mode === "batida" ? "boca" : "canto",
    volumeDb: -3, muted: false, solo: false, darkness: 0, reverb: 0.15, echo: 0,
    notes: repeatPhrase(notes, phraseBars(notes, total), total), hits: repeatPhrase(hits, phraseBars(hits, total), total),
  };
  currentEngine()?.setPreview(isEmptyCapture(take.capture) || take.listenTo === "voz" ? null : part);
}

/** Mostra o canto como som. Com o loop já tocando, a prévia entra no ponto em que ele está, sem voltar ao começo. */
export function hearTake(): void {
  const engine = currentEngine();
  const { take } = get();
  if (!take || !engine) return;
  previewTake();
  if (!engine.playing && !isEmptyCapture(take.capture)) void engine.play({ from: 0, rehearse: true });
}

/** O botão Ouvir volta ao começo: quem clica quer ouvir agora, e não quando a volta chegar lá. */
export function replayTake(): void {
  const { take } = get();
  const engine = currentEngine();
  if (!take || !engine || isEmptyCapture(take.capture)) return;
  previewTake();
  if (take.listenTo === "voz") void playVoice(engine, take); else void engine.play({ from: 0, rehearse: true });
}
export function silenceTake(): void { stopVoice(); pause(); }

export function listenTo(what: SungTake["listenTo"]): void {
  const { take } = get();
  if (!take || take.listenTo === what) return;
  stopVoice();
  set({ take: { ...take, listenTo: what } });
  replayTake();
}

// ---------- Encaixar ----------

function update(take: SungTake, change: Partial<Pick<SungTake, "fit" | "edits" | "playAs" | "listenTo">>): SungTake {
  const next = { ...take, ...change };
  const updated = { ...next, ...fitToLoop(next.heard, next.fit, next.edits) };
  const { picked } = get();
  set({ take: updated, picked: picked === null ? null : Math.min(picked, updated.capture.notes.length - 1) });
  return updated;
}
/** Mexer nas notas é para ouvir as notas, mesmo depois de ter ouvido a voz. */
function change(edit: Partial<Pick<SungTake, "fit" | "edits" | "playAs">>): void {
  const { take } = get();
  if (!take) return;
  stopVoice();
  update(take, { ...edit, listenTo: "notas" });
  hearTake();
}
const refit = (fit: Partial<Fit>, edits?: SungTake["edits"]): void => {
  const { take } = get();
  if (take) change({ fit: { ...take.fit, ...fit }, ...(edits ? { edits } : {}) });
};

/** Quanto o app ajuda e qual das melodias ele usa. As correções à mão eram da melodia anterior. */
export function setHelp(help: Help, version = 0): void {
  useSettings.setState({ help });
  set({ picked: null });
  refit({ help, version }, new Map());
}
export function setStrength(strength: number): void {
  useSettings.setState({ strength });
  refit({ strength });
}
export const startOnOne = (fromFirst: boolean): void => refit({ fromFirst });
export const playAs = (instrument: InstrumentId): void => change({ playAs: instrument });

/** Ouve a mesma gravação de outro jeito. */
async function hearAgain(mode: SingMode, how: { join?: boolean; split?: boolean } = {}): Promise<void> {
  const { take, step } = get();
  if (!take || step !== "idle") return;
  const mine = nextTurn();
  stopVoice();
  set({ step: "analysing", picked: null });
  const measured = await measure(take.recording, mode, { ...take.placing, loopBeats: take.fit.loopBeats }, { split: take.split, ...how });
  if (!isTurn(mine)) return;
  if (measured) useSettings.setState({ singMode: mode });
  const sameKind = mode === take.heard.mode;
  set({ step: "idle", take: measured ? { ...measured, ...(sameKind ? { playAs: take.playAs, after: take.after } : {}) } : take });
  hearTake();
}
/** Como melodia ou como batida. */
export async function remeasure(mode: SingMode): Promise<void> { if (get().take?.heard.mode !== mode) await hearAgain(mode); }
/** Com as voltas repetidas juntas em uma frase, ou só com a primeira. */
export const joinRepeats = (join: boolean): Promise<void> => hearAgain("melodia", { join });
/** O app achou que uma parte do canto era fala. O pedido que saiu dela não vale mais. */
export async function allSung(): Promise<void> {
  const { take, step } = get();
  if (!take || step !== "idle") return;
  set({ request: take.waiting });
  await hearAgain("melodia", { split: false });
}

/** Coloca o canto na música com o instrumento escolhido. Não precisa do Helium: o botão já diz tudo. */
export async function placeTake(): Promise<void> {
  const { take } = get();
  if (!take || isEmptyCapture(take.capture)) return;
  const { song, repeating } = useStudio.getState();
  const { capture, playAs: instrument } = take;
  const label = INSTRUMENT_LABELS[instrument], bars = phraseBars(take.heard.mode === "batida" ? capture.hits : capture.notes, loopBeats(song));
  const same = song.parts.filter((part) => part.instrument === instrument).length;
  const fixed = take.fit.help === "cantei" ? 0 : take.marks.filter((mark) => mark.changed).length;
  const args = { name: same > 0 ? `${label} ${same + 1}` : label, instrument, events_from: "captured", ...(bars < song.loopBars ? { repeat_bars: bars } : {}), ...(repeating ? { sections: [repeating] } : {}) };
  await placeCapture(args, capture, `O que eu cantei como ${label}`, fixed === 0 ? "" : ` Acertei ${fixed} que ${fixed === 1 ? "saiu" : "saíram"} do tom.`, () => discardTake(true));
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
  update(take, { edits: new Map(take.edits).set(take.marks[picked!]!.source, edit(note.pitch)) });
  previewTake();
  hearPicked();
}
/** Troca a nota escolhida por outra. */
export const setPicked = (pitch: string): void => correct(() => pitch);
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
  if (!(await command("set_song", { loop_bars: bars }))) return;
  if (get().take?.listenTo === "voz") replayTake(); else hearTake();
}
// O loop pode mudar por qualquer botão enquanto o canto espera um nome; o encaixe acompanha.
useStudio.subscribe(({ song }, before) => {
  const { take } = get();
  if (!take || song.loopBars === before.song.loopBars) return;
  update(take, { fit: { ...take.fit, loopBeats: loopBeats(song) } });
  if (get().step === "idle") previewTake();
});

/** Tira o canto do som sem jogá-lo fora. */
export function hushTake(): void {
  if (!get().take) return;
  stopVoice();
  const engine = currentEngine();
  engine?.setPreview(null);
  // Sem nenhuma parte, só a prévia tocava.
  if (useStudio.getState().song.parts.length === 0) { engine?.pause(); engine?.rewind(); }
}

/** Quando o canto virou parte da música, a prévia segue soando até a parte entrar na próxima volta. */
export function discardTake(accepted = false): void {
  const { take } = get();
  if (!take) return;
  if (accepted) { stopVoice(); currentEngine()?.retirePreview(); } else { hushTake(); set({ request: take.waiting }); }
  set({ take: null, picked: null });
}
