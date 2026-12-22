import { hzToMidi, isInKey, midiToPitch, pitchToMidi, type Key, type Note } from "@songdev/core";
import { create } from "zustand";
import { hearNote } from "./audio.ts";
import { command, useStudio } from "./studio.ts";
import { useVoice } from "./voice-state.ts";

/** Toques seguidos na seta viram um comando só, e o Desfazer volta todos de uma vez. */
const SETTLE_MS = 400;
const MAX_OPTIONS = 3;

/** A nota de uma faixa que está sendo corrigida. */
export interface NoteDraft {
  /** Cada escolha é uma edição nova, mesmo na mesma nota. */
  id: number;
  partId: string;
  index: number;
  /** Onde ela está e qual é, para achá-la de novo se a música mudar por fora. */
  startBeat: number;
  pitch: string;
  /** Quanto a nota já andou na tela além do que o servidor devolveu. */
  semitones: number;
  /** A parte disso que já está a caminho. */
  sent: number;
  /** O que foi cantado de verdade, em Hz. O servidor esquece isso quando a nota muda. */
  sungHz: number | null;
  /** Notas para trocar, sempre as mesmas enquanto a pessoa experimenta. */
  options: readonly string[];
}
export const useNoteEdit = create<{ draft: NoteDraft | null }>(() => ({ draft: null }));

const show = (draft: NoteDraft | null): void => useNoteEdit.setState({ draft });
const current = (): NoteDraft | null => useNoteEdit.getState().draft;
const notesOf = (partId: string): readonly Note[] => useStudio.getState().song.parts.find((p) => p.id === partId)?.notes ?? [];

export const moved = (note: Note, semitones: number): Note =>
  semitones === 0 ? note : { ...note, pitch: midiToPitch(Math.min(127, Math.max(0, pitchToMidi(note.pitch)! + semitones))) };

/** A nota como está, a que saiu da boca e as vizinhas dentro do tom. */
export function optionsFor({ pitch, sungHz }: Pick<Note, "pitch" | "sungHz">, key: Key): string[] {
  const midi = pitchToMidi(pitch)!;
  const neighbour = (way: 1 | -1) => [1, 2, 3].map((n) => midi + way * n).find((m) => isInKey(m, key)) ?? midi + way;
  const all = [midi, ...(sungHz ? [Math.round(hzToMidi(sungHz))] : []), neighbour(-1), neighbour(1)];
  return [...new Set(all)].filter((m) => m >= 0 && m <= 127).slice(0, MAX_OPTIONS).map(midiToPitch);
}

let count = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let removing = false;

function start(partId: string, index: number): void {
  const note = notesOf(partId)[index];
  if (note) show({ id: ++count, partId, index, startBeat: note.startBeat, pitch: note.pitch, semitones: 0, sent: 0, sungHz: note.sungHz ?? null, options: optionsFor(note, useStudio.getState().song.key) });
}
function hear(): void {
  const draft = current(), note = draft && notesOf(draft.partId)[draft.index];
  if (note && useVoice.getState().step === "idle") void hearNote(draft.partId, moved(note, draft.semitones).pitch);
}

/** Escolhe uma nota da faixa, ou nenhuma. Só uma nota da música inteira fica escolhida por vez. */
export function pickLaneNote(partId: string | null, index: number | null = null): void {
  void flush();
  if (partId === null || index === null) { if (current()) show(null); return; }
  start(partId, index);
  hear();
}

export function shiftLaneNote(semitones: number): void {
  const draft = current();
  if (!draft || semitones === 0) return;
  show({ ...draft, semitones: draft.semitones + semitones });
  hear();
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), SETTLE_MS);
}

/** Troca a nota escolhida por outra. */
export function swapLaneNote(pitch: string): void {
  const draft = current(), note = draft && notesOf(draft.partId)[draft.index];
  if (note) shiftLaneNote(pitchToMidi(pitch)! - pitchToMidi(moved(note, draft.semitones).pitch)!);
}

/** Manda o que ainda não foi. */
async function flush(): Promise<void> {
  clearTimeout(timer);
  const draft = current();
  const semitones = draft ? draft.semitones - draft.sent : 0;
  if (!draft || semitones === 0) return;
  show({ ...draft, sent: draft.sent + semitones });
  const ok = await command("edit_notes", { part_id: draft.partId, operation: "shift_note", note_index: draft.index, semitones });
  const now = current();
  // Outra nota foi escolhida enquanto isso: esta já não está em edição.
  if (now?.id !== draft.id) return;
  show({ ...now, semitones: ok ? now.semitones - semitones : 0, sent: ok ? now.sent - semitones : 0 });
}

export async function removeLaneNote(): Promise<void> {
  const draft = current();
  if (!draft || removing) return;
  removing = true;
  await flush();
  const { partId, index } = draft;
  const from = notesOf(partId)[index]?.startBeat ?? 0;
  const ok = await command("edit_notes", { part_id: partId, operation: "delete_note", note_index: index });
  removing = false;
  if (!ok || current()?.id !== draft.id) return;
  // Numa frase que se repete saem várias notas de uma vez; a escolha passa para a seguinte no tempo.
  const left = notesOf(partId), next = left.findIndex((n) => n.startBeat >= from - 0.01);
  start(partId, next < 0 ? left.length - 1 : next);
}

// As notas podem mudar por fora: desfazer, um pedido novo, a parte apagada.
useStudio.subscribe(({ song }, before) => {
  const draft = current();
  if (!draft || removing || song === before.song) return;
  const together = notesOf(draft.partId).map((note, index) => ({ ...note, index })).filter((note) => Math.abs(note.startBeat - draft.startBeat) < 0.01);
  const found = together.find((note) => note.pitch === draft.pitch) ?? (together.length === 1 ? together[0] : together.find((note) => note.index === draft.index));
  if (!found) { clearTimeout(timer); show(null); return; }
  if (found.index !== draft.index || found.pitch !== draft.pitch) show({ ...draft, index: found.index, pitch: found.pitch });
});
