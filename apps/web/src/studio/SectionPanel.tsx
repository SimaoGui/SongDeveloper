import { BEATS_PER_BAR, clock, MAX_SECTION_BARS, suggestSections, type Section } from "@songdev/core";
import { useEffect, useState } from "react";
import { closePanel, openSection } from "../state/panel.ts";
import { command, repeatSection, useStudio, visit } from "../state/studio.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { capital } from "../ui/instruments.ts";
import { NumberField } from "../ui/NumberField.tsx";
import { Switch } from "./Switch.tsx";

const NEXT = ["Verso", "Pré-refrão", "Refrão", "Ponte", "Solo", "Final"];

/** O nome, o tamanho e quem toca em uma seção. */
export function SectionPanel({ section }: { section: Section }) {
  const song = useStudio((s) => s.song), repeating = useStudio((s) => s.repeating === section.id);
  const sections = song.sections!, at = sections.indexOf(section), { loopBars } = song;
  const edit = (operation: string, change: Record<string, unknown> = {}) => command("edit_section", { operation, section_id: section.id, ...change });
  const resize = (bars: number) => edit("update", { bars });
  // De volta em volta do loop. Um tamanho quebrado, digitado no campo, vai para a volta inteira mais próxima.
  const shorter = (bars: number) => (Math.ceil(bars / loopBars) - 1) * loopBars, longer = (bars: number) => (Math.floor(bars / loopBars) + 1) * loopBars;
  /** Cada clique parte do que o anterior deixou, mesmo que a tela ainda não mostre. */
  const again = (operation: string, change: (now: Section, at: number) => Record<string, unknown>) => void command("edit_section", () => {
    const list = useStudio.getState().song.sections ?? [], index = list.findIndex((s) => s.id === section.id);
    return { operation, section_id: section.id, ...change(list[index] ?? section, index < 0 ? at : index) };
  });

  /** Outra seção logo depois desta. Um segundo refrão já nasce igual ao primeiro. */
  async function add(name: string, twin: Section | undefined): Promise<void> {
    const position = at + 2;
    const done = twin ? command("edit_section", { operation: "duplicate", section_id: twin.id, position }) : command("edit_section", { operation: "add", position, ...suggestSections(song, [{ name }])[0]! });
    if (!(await done)) return;
    const added = useStudio.getState().song.sections?.find((s) => !sections.some((old) => old.id === s.id));
    if (!added) return;
    openSection(added.id);
    await visit(added.id);
  }

  return (
    <>
      <section>
        <NameField value={section.name} onCommit={(name) => edit("update", { name })} />
        <div className="linha-campo">
          <span>Compassos</span>
          <div className="passos">
            <Button className="bt so-ic pequeno cheio" aria-label="Encurtar" title="Encurtar" off={shorter(section.bars) < 1} onClick={() => again("update", ({ bars }) => ({ bars: Math.max(1, shorter(bars)) }))}><Icon name="minus" /></Button>
            <span className="campo caixa"><NumberField label="Compassos da seção" value={section.bars} min={1} max={MAX_SECTION_BARS} onCommit={resize} /></span>
            <Button className="bt so-ic pequeno cheio" aria-label="Alongar" title="Alongar" off={longer(section.bars) > MAX_SECTION_BARS} onClick={() => again("update", ({ bars }) => ({ bars: Math.min(MAX_SECTION_BARS, longer(bars)) }))}><Icon name="plus" /></Button>
          </div>
        </div>
        <div className="linha-campo num"><span>Duração</span><span className="quieto">{clock((section.bars * BEATS_PER_BAR * 60) / song.bpm)}</span></div>
        <Switch on={repeating} plain onChange={(on) => void repeatSection(on ? section.id : null)}>Repetir só esta seção</Switch>
      </section>
      <section>
        <h3>Quem toca</h3>
        {song.parts.length === 0 && <p className="quieto miudo">A música ainda não tem partes.</p>}
        {song.parts.map((part) => <Switch key={part.id} on={!section.silent.includes(part.id)} plain onChange={(on) => void command("place_part", { part_id: part.id, plays: on ? "also" : "not", sections: [section.id] })}>{capital(part.name)}</Switch>)}
      </section>
      <section>
        <h3>Acrescentar depois desta</h3>
        <div className="fichas">{NEXT.map((name) => <button key={name} type="button" onClick={() => void add(name, sections.find((s) => s.name === name))}>{name}</button>)}</div>
      </section>
      <section>
        <h3>Esta seção</h3>
        <div className="botoes">
          <Button className="bt cheio pequeno" off={at === 0} onClick={() => again("move", (_, now) => ({ position: Math.max(1, now) }))}>Mover para antes</Button>
          <Button className="bt cheio pequeno" off={at === sections.length - 1} onClick={() => again("move", (_, now) => ({ position: now + 2 }))}>Mover para depois</Button>
          <button type="button" className="bt cheio pequeno" onClick={() => void add(section.name, section)}>Duplicar</button>
          <button type="button" className="bt cheio pequeno" onClick={() => void edit("remove")}>Tirar</button>
          <button type="button" className="bt cheio pequeno" onClick={() => { closePanel(); void command("set_sections", { sections: [] }); }}>Voltar a um loop só</button>
        </div>
      </section>
    </>
  );
}

/** Vale ao sair do campo ou com Enter. Vazio, volta o nome de antes. */
function NameField({ value, onCommit }: { value: string; onCommit: (name: string) => Promise<boolean> }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    const name = text.trim();
    if (!name || name === value) { setText(value); return; }
    void onCommit(name).then((ok) => { if (!ok) setText(value); });
  };
  return (
    <label className="linha-campo">
      <span>Nome</span>
      <span className="campo caixa nome"><input type="text" value={text} maxLength={40} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} /></span>
    </label>
  );
}
