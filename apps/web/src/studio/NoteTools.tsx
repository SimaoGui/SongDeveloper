import { noteLabel } from "@songdev/core";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import type { NoteActions } from "./NotePicker.tsx";

/** Botões da nota escolhida, para quem não usa as setas do teclado. */
export function NoteTools({ pitch, actions, only = false }: { pitch: string; actions: NoteActions; only?: boolean }) {
  const name = noteLabel(pitch);
  return (
    <div className="nota-mexer" role="group" aria-label={`Corrigir a nota ${name}`}>
      <output>{name}</output>
      <button type="button" className="botao pequeno" onClick={() => actions.shift(1)} aria-label="Subir meio tom" title="Subir meio tom (seta para cima)"><Icon name="up" size={18} /></button>
      <button type="button" className="botao pequeno" onClick={() => actions.shift(-1)} aria-label="Descer meio tom" title="Descer meio tom (seta para baixo)"><Icon name="down" size={18} /></button>
      <Button className="botao pequeno" off={only} onClick={actions.remove} aria-label="Apagar a nota" title={only ? "É a única nota" : "Apagar a nota (Delete)"}><Icon name="trash" size={18} /></Button>
      <button type="button" className="botao pequeno" onClick={() => actions.pick(null)} aria-label="Terminar a correção" title="Terminar a correção (Esc)"><Icon name="check" size={18} /></button>
    </div>
  );
}
