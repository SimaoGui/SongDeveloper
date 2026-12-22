import { noteLabel } from "@songdev/core";
import type { ReactNode } from "react";
import { noteName } from "../mic/pitch-text.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import type { NoteActions } from "./NotePicker.tsx";

/** Fechar a barra devolve o foco à nota. */
const backToNote = () => document.querySelector<HTMLElement>("#conteudo :is(.nota, .bloco)[aria-pressed=\"true\"]")?.focus({ preventScroll: true });

interface Props { pitch: string; detail: ReactNode; options: readonly string[]; only: boolean; actions: NoteActions; wordy?: boolean }

/** O que dá para fazer com a nota escolhida, para quem não usa as setas do teclado. */
export function NoteBar({ pitch, detail, options, only, actions, wordy = false }: Props) {
  return (
    <>
      <p><strong>{noteLabel(pitch)}</strong> <span className="quieto num">{detail}</span></p>
      {wordy && <span className="quieto trocar">Trocar por</span>}
      <div className="fichas">
        {options.map((option) => <button key={option} type="button" aria-pressed={option === pitch} aria-label={`Trocar por ${noteLabel(option)}`} title={noteLabel(option)} onClick={() => actions.swap(option)}>{noteName(option)}</button>)}
      </div>
      <button type="button" className="bt so-ic pequeno" aria-label="Subir meio tom" title="Subir meio tom" onClick={() => actions.shift(1)}><Icon name="raise" /></button>
      <button type="button" className="bt so-ic pequeno" aria-label="Descer meio tom" title="Descer meio tom" onClick={() => actions.shift(-1)}><Icon name="lower" /></button>
      <Button className="bt so-ic pequeno" off={only} aria-label="Apagar a nota" title={only ? "É a única nota" : "Apagar a nota"} onClick={actions.remove}><Icon name="trash" /></Button>
      <button type="button" className="bt so-ic pequeno fecha" aria-label="Fechar" title="Fechar" onClick={() => { backToNote(); actions.pick(null); }}><Icon name="close" /></button>
    </>
  );
}
