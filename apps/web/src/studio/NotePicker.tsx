import { noteLabel, type Note } from "@songdev/core";
import { useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { nearestNote } from "./note-place.ts";

/** O que dá para fazer com as notas de um desenho. */
export interface NoteActions {
  pick: (index: number | null) => void;
  /** Move a nota escolhida; semitons para cima ou para baixo. */
  shift: (semitones: number) => void;
  /** Troca a nota escolhida por outra. */
  swap: (pitch: string) => void;
  remove: () => void;
}

/** Como uma nota aparece. `label` é o que o leitor de tela diz depois do nome; `key` acompanha a nota quando outra é apagada. */
export interface NoteLook { key?: number; style: CSSProperties; label?: string; data?: Record<`data-${string}`, string | number | undefined>; inside?: ReactNode }

interface Props {
  label: string;
  className: string;
  style?: CSSProperties;
  noteClass: "nota" | "bloco";
  notes: readonly Note[];
  picked: number | null;
  actions: NoteActions;
  look: (note: Note, index: number) => NoteLook;
  /** Atrás das notas. */
  children?: ReactNode;
  /** Na frente delas. */
  front?: ReactNode;
}

/** Posição como o músico conta: compasso e tempo, com o quarto de tempo mais próximo. */
function beatText(beat: number): string {
  const quarters = Math.round(beat * 4);
  return `compasso ${Math.floor(quarters / 16) + 1}, tempo ${String((quarters % 16) / 4 + 1).replace(".", ",")}`;
}

/**
 * Teclas da nota escolhida. Devolve falso para as que não são dela.
 * Esquerda e direita escolhem outra; para cima e para baixo mudam a altura; Delete apaga; Esc termina.
 */
export function noteKey(event: KeyboardEvent, picked: number | null, total: number, actions: NoteActions): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  const current = Math.min(picked ?? 0, total - 1);
  const move = (semitones: number) => () => { if (picked === null) actions.pick(current); actions.shift(semitones); };
  const act: Record<string, (() => void) | undefined> = {
    ArrowLeft: () => actions.pick(picked === null ? current : Math.max(0, current - 1)),
    ArrowRight: () => actions.pick(picked === null ? current : Math.min(total - 1, current + 1)),
    ArrowUp: move(1), ArrowDown: move(-1),
    ...(picked === null ? {} : { Delete: actions.remove, Backspace: actions.remove, Escape: () => actions.pick(null) }),
  };
  if (!act[event.key]) return false;
  event.preventDefault();
  event.stopPropagation();
  act[event.key]!();
  return true;
}

/** Notas que dá para escolher e corrigir. Só uma entra na ordem do Tab. */
export function NotePicker({ label, className, style, noteClass, notes, picked, actions, look, children, front }: Props) {
  const group = useRef<HTMLDivElement>(null);
  /** O foco acompanha a escolha feita aqui dentro, inclusive depois de apagar. */
  const follow = useRef(false);
  const current = Math.min(picked ?? 0, notes.length - 1);
  const buttons = () => [...group.current!.querySelectorAll<HTMLButtonElement>("button")];
  useLayoutEffect(() => {
    if (!follow.current || picked === null) return;
    if (document.activeElement !== document.body && !group.current!.contains(document.activeElement)) return;
    const button = buttons()[current];
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current, picked, notes]);

  function click(event: MouseEvent): void {
    const all = buttons();
    // detail 0: Enter, Espaço ou leitor de tela, sem posição na tela.
    const found = event.detail === 0 ? all.indexOf(event.target as HTMLButtonElement) : nearestNote(all.map((b) => b.getBoundingClientRect()), event.clientX, event.clientY);
    // O segundo toque na mesma nota a solta.
    const index = found === null || found < 0 || found === picked ? null : found;
    follow.current = index !== null;
    if (index === null && picked === null) return;
    actions.pick(index);
    if (index !== null) all[index]?.focus({ preventScroll: true });
  }

  return (
    <div
      className={className} style={style} ref={group} role="group" onClick={click}
      aria-label={`${label}. Setas para os lados escolhem a nota; para cima e para baixo mudam a altura; Delete apaga.`}
      onKeyDown={(event) => { if (noteKey(event, picked, notes.length, actions)) follow.current = event.key !== "Escape"; }}
    >
      {children}
      {notes.map((note, i) => {
        const { key = i, style: at, label: more, data, inside } = look(note, i);
        const said = `${noteLabel(note.pitch)}${more ? `, ${more}` : ""}, ${beatText(note.startBeat)}`;
        return <button key={key} type="button" className={noteClass} tabIndex={i === current ? 0 : -1} aria-pressed={picked === i} aria-label={said} title={said} style={at} {...data}>{inside}</button>;
      })}
      {front}
    </div>
  );
}
