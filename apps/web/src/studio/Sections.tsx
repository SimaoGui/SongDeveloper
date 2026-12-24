import { BEATS_PER_BAR, clock, loopBeats, sectionLabel, songSeconds, suggestSections, USUAL_SECTIONS, type Section } from "@songdev/core";
import { useLayoutEffect, useRef, type MouseEvent } from "react";
import { openSection, toggleSection, usePanel } from "../state/panel.ts";
import { command, repeatSection, useStudio, visit } from "../state/studio.ts";
import { Icon } from "../ui/icons.tsx";
import { bars } from "../ui/instruments.ts";

/** Um ponto de partida: a pessoa muda o resto depois, na tela ou pedindo. */
export const divide = (): void => void command("set_sections", { sections: suggestSections(useStudio.getState().song, USUAL_SECTIONS) });

/** A música inteira, seção por seção. A régua e as faixas, embaixo, mostram a volta do loop em que a barra está. */
export function SectionStrip({ sections }: { sections: readonly Section[] }) {
  const song = useStudio((s) => s.song), current = useStudio((s) => s.section), repeating = useStudio((s) => s.repeating);
  const opened = usePanel((s) => (s.panel === "secao" ? s.section : null));
  const here = sections.find((s) => s.id === current) ?? sections[0]!, name = sectionLabel(sections, here);
  const row = useRef<HTMLDivElement>(null);

  // Só a fila anda para mostrar a seção; a página fica onde a pessoa a deixou.
  useLayoutEffect(() => {
    const list = row.current!, block = list.querySelector<HTMLElement>("[data-aqui]")!;
    const left = block.offsetLeft - list.offsetLeft, right = left + block.offsetWidth;
    if (left < list.scrollLeft) list.scrollLeft = left - 16;
    else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth + 16;
  }, [here.id]);

  /** O clique leva para a volta do loop que está embaixo do ponteiro. Pelo teclado, para o começo da seção. */
  const go = (section: Section) => ({ detail, clientX, currentTarget }: MouseEvent) => {
    const { left, width } = currentTarget.getBoundingClientRect();
    const beat = detail === 0 ? 0 : ((clientX - left) / width) * section.bars * BEATS_PER_BAR;
    void visit(section.id, Math.floor(Math.max(0, beat) / loopBeats(song)));
    if (opened) openSection(section.id);
  };

  return (
    <div className="secoes" role="group" aria-label="Seções da música">
      <div className="faixa-ficha">
        <div className="faixa-titulo">
          <button type="button" className="faixa-nome" aria-expanded={opened === here.id} title="Mudar esta seção" onClick={() => toggleSection(here.id)}><Icon name="sections" /><span>{name}</span></button>
          <button type="button" className="faixa-timbre num" aria-label={`A música tem ${clock(songSeconds(song))}. Mudar a seção ${name}`} onClick={() => toggleSection(here.id)}><span>Música de {clock(songSeconds(song))}</span><Icon name="next" /></button>
        </div>
        <button type="button" className="bt so-ic pequeno" aria-pressed={repeating !== null} aria-label={`Repetir ${name}`} title={repeating === null ? "Repetir só esta seção" : "Voltar a tocar a música inteira"} onClick={() => void repeatSection(repeating === null ? here.id : null)}><Icon name="repeat" /></button>
      </div>
      <div className="secoes-fila" ref={row}>
        {sections.map((section) => {
          const label = sectionLabel(sections, section), playing = song.parts.filter((p) => !section.silent.includes(p.id));
          return (
            <button
              key={section.id} type="button" className="secao" style={{ "--tamanho": section.bars }} aria-current={section === here ? "true" : undefined}
              data-aqui={section === here ? "sim" : undefined} data-aberta={opened === section.id ? "sim" : undefined}
              aria-label={`${label}, ${bars(section.bars)}, ${playing.length === song.parts.length ? "todas as partes" : playing.map((p) => p.name).join(", ") || "em silêncio"}`} title={`Ir para ${label}`} onClick={go(section)}
            >
              <span className="secao-nome">{section.name}{repeating === section.id && <Icon name="repeat" />}</span>
              <span className="secao-partes" aria-hidden="true">{song.parts.map((part) => <i key={part.id} data-toca={section.silent.includes(part.id) ? "nao" : "sim"} />)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
