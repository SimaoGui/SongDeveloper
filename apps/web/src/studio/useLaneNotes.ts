import { midiToPitch, pitchToMidi, type Note, type Part } from "@songdev/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { hearNote } from "../state/audio.ts";
import { command, useStudio } from "../state/studio.ts";
import { useVoice } from "../state/voice-state.ts";
import type { NoteActions } from "./NotePicker.tsx";

/** Toques seguidos na seta viram um comando só, e o Desfazer volta todos de uma vez. */
const SETTLE_MS = 400;

/** id: cada escolha é uma edição nova, mesmo na mesma nota. semitones: quanto a nota já andou na tela além do que o servidor devolveu. sent: a parte disso que já está a caminho. */
interface Draft { id: number; index: number; semitones: number; sent: number }

const moved = (note: Note, semitones: number): Note =>
  semitones === 0 ? note : { ...note, pitch: midiToPitch(Math.min(127, Math.max(0, pitchToMidi(note.pitch)! + semitones))) };

class NoteEditor {
  draft: Draft | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #removing = false;
  #count = 0;
  constructor(readonly partId: string, readonly show: (draft: Draft | null) => void) {}

  get #notes(): readonly Note[] { return useStudio.getState().song.parts.find((p) => p.id === this.partId)?.notes ?? []; }
  #set(draft: Draft | null): void { this.draft = draft; this.show(draft); }
  #start(index: number): void { this.#set({ id: ++this.#count, index, semitones: 0, sent: 0 }); }
  #hear(): void {
    const note = this.draft && this.#notes[this.draft.index];
    if (note && useVoice.getState().step === "idle") void hearNote(this.partId, moved(note, this.draft!.semitones).pitch);
  }

  pick = (index: number | null): void => {
    void this.flush();
    if (index === null) this.#set(null); else this.#start(index);
    this.#hear();
  };

  shift = (semitones: number): void => {
    if (!this.draft) return;
    this.#set({ ...this.draft, semitones: this.draft.semitones + semitones });
    this.#hear();
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.flush(), SETTLE_MS);
  };

  /** Manda o que ainda não foi. */
  flush = async (): Promise<void> => {
    clearTimeout(this.#timer);
    const draft = this.draft;
    if (!draft) return;
    const semitones = draft.semitones - draft.sent;
    if (semitones === 0) return;
    draft.sent += semitones;
    const ok = await command("edit_notes", { part_id: this.partId, operation: "shift_note", note_index: draft.index, semitones });
    const { draft: now } = this;
    // Outra nota foi escolhida enquanto isso: esta já não está em edição.
    if (now?.id !== draft.id) return;
    this.#set({ ...now, semitones: ok ? now.semitones - semitones : 0, sent: ok ? now.sent - semitones : 0 });
  };

  remove = async (): Promise<void> => {
    if (!this.draft || this.#removing) return;
    this.#removing = true;
    await this.flush();
    const { index } = this.draft;
    const start = this.#notes[index]?.startBeat ?? 0;
    const ok = await command("edit_notes", { part_id: this.partId, operation: "delete_note", note_index: index });
    this.#removing = false;
    if (!ok) return;
    // Numa frase que se repete saem várias notas de uma vez; a escolha passa para a seguinte no tempo.
    const next = this.#notes.findIndex((n) => n.startBeat >= start - 0.01);
    this.#start(next < 0 ? this.#notes.length - 1 : next);
  };
}

/** Corrigir as notas de uma faixa: a tela muda na hora, e o servidor confirma logo depois. */
export function useLaneNotes(part: Part): { notes: readonly Note[]; picked: number | null; actions: NoteActions } {
  const [draft, setDraft] = useState<Draft | null>(null);
  const editor = useRef<NoteEditor>(null);
  editor.current ??= new NoteEditor(part.id, setDraft);
  const live = editor.current;
  useEffect(() => () => void live.flush(), [live]);
  // As notas podem mudar por fora (desfazer, um pedido novo).
  const picked = draft && draft.index < part.notes.length ? draft.index : null;
  useLayoutEffect(() => { if (draft && picked === null) live.pick(null); }, [draft, picked, live]);
  const notes = useMemo(() => (picked === null ? part.notes : part.notes.map((n, i) => (i === picked ? moved(n, draft!.semitones) : n))), [part.notes, picked, draft]);
  const actions = useMemo<NoteActions>(() => ({ pick: live.pick, shift: live.shift, remove: () => void live.remove() }), [live]);
  return { notes, picked, actions };
}
