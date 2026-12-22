import { noteLabel, type Note } from "@songdev/core";
import { useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { formatHz } from "../mic/pitch-text.ts";
import { nearestNote } from "./note-place.ts";

/** O que dá para fazer com as notas de um desenho. */
export interface NoteActions {
  pick: (index: number | null) => void;
  /** Move a nota escolhida; semitons para cima ou para baixo. */
  shift: (semitones: number) => void;
  remove: () => void;
}

interface Props {
  label: string;
  className: string;
  notes: readonly Note[];
  picked: number | null;
  actions: NoteActions;
  place: (note: Note, index: number) => CSSProperties;
}

/** Posição como o músico conta: compasso e tempo, com o quarto de tempo mais próximo. */
function beatText(beat: number): string {
  const quarters = Math.round(beat * 4);
  return `compasso ${Math.floor(quarters / 16) + 1}, tempo ${String((quarters % 16) / 4 + 1).replace(".", ",")}`;
}
const describe = (n: Note) => `${noteLabel(n.pitch)}, ${beatText(n.startBeat)}${n.sungHz ? `, cantada em ${formatHz(n.sungHz)} Hz` : ""}`;

/**
 * Notas que dá para escolher e corrigir. Só uma entra na ordem do Tab:
 * esquerda e direita escolhem, para cima e para baixo mudam a altura, Delete apaga.
 */
export function NotePicker({ label, className, notes, picked, actions, place }: Props) {
  const group = useRef<HTMLDivElement>(null);
  /** O foco acompanha a escolha feita aqui dentro, inclusive depois de apagar. */
  const follow = useRef(false);
  const current = Math.min(picked ?? 0, notes.length - 1);
  const buttons = () => [...group.current!.querySelectorAll<HTMLButtonElement>("button")];
  useLayoutEffect(() => {
    if (!follow.current || picked === null) return;
    if (document.activeElement === document.body || group.current!.contains(document.activeElement)) buttons()[current]?.focus({ preventScroll: true });
  }, [current, picked, notes]);

  function keys(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const act: Record<string, () => void> = {
      ArrowLeft: () => actions.pick(picked === null ? current : Math.max(0, current - 1)),
      ArrowRight: () => actions.pick(picked === null ? current : Math.min(notes.length - 1, current + 1)),
      ArrowUp: () => { if (picked === null) actions.pick(current); actions.shift(1); },
      ArrowDown: () => { if (picked === null) actions.pick(current); actions.shift(-1); },
      Delete: actions.remove, Backspace: actions.remove,
      Escape: () => actions.pick(null),
    };
    if (!act[event.key] || ((event.key === "Delete" || event.key === "Backspace" || event.key === "Escape") && picked === null)) return;
    event.preventDefault();
    event.stopPropagation();
    follow.current = event.key !== "Escape";
    act[event.key]!();
  }

  function click(event: MouseEvent): void {
    const all = buttons();
    // detail 0: Enter, Espaço ou leitor de tela, sem posição na tela.
    const index = event.detail === 0 ? all.indexOf(event.target as HTMLButtonElement) : nearestNote(all.map((b) => b.getBoundingClientRect()), event.clientX, event.clientY);
    follow.current = index !== null && index >= 0;
    actions.pick(index !== null && index >= 0 ? index : null);
    if (follow.current) all[index!]?.focus({ preventScroll: true });
  }

  return (
    <div className={className} ref={group} role="group" aria-label={`${label}. Setas para os lados escolhem a nota; para cima e para baixo mudam a altura; Delete apaga.`} onKeyDown={keys} onClick={click}>
      {notes.map((n, i) => (
        <button key={i} type="button" className="nota" tabIndex={i === current ? 0 : -1} aria-pressed={picked === i} aria-label={describe(n)} title={describe(n)} style={place(n, i)} />
      ))}
    </div>
  );
}
