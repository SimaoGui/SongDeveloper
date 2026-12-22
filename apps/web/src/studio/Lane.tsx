import { INSTRUMENTS, INSTRUMENT_LABELS, isAudible, loopBeats, noteLabel, phraseBars, type Part } from "@songdev/core";
import { useId, useState } from "react";
import { currentEngine } from "../state/audio.ts";
import { command, select, useStudio } from "../state/studio.ts";
import { Icon } from "../ui/icons.tsx";
import { FAMILY, FAMILY_ICON } from "../ui/instruments.ts";
import { Slider } from "../ui/Slider.tsx";
import { DrumGrid, NoteRoll } from "./Roll.tsx";

const percent = (v: number) => `${Math.round(v * 100)}%`;
const decibels = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v)} dB`;
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function Lane({ part }: { part: Part }) {
  const song = useStudio((s) => s.song);
  const waiting = useStudio((s) => s.waiting.has(part.id));
  const landed = useStudio((s) => s.landed.get(part.id));
  const selected = useStudio((s) => s.selected === part.id);
  const [open, setOpen] = useState(false);
  const panel = useId();
  const family = FAMILY[part.instrument];
  const drums = part.instrument === "drum_kit";
  const silent = !isAudible(part, song);
  const beats = loopBeats(song);
  const phrase = phraseBars([...part.notes, ...part.hits], beats);
  const mix = (change: Record<string, unknown>) => command("mix_part", { part_id: part.id, ...change });
  const edit = (change: Record<string, unknown>) => void command("edit_notes", { part_id: part.id, ...change });

  return (
    <li className="faixa" data-familia={family} data-calada={silent ? "sim" : undefined} data-escolhida={selected ? "sim" : undefined}>
      <div className="faixa-ficha">
        <button type="button" className="faixa-nome" aria-pressed={selected} onClick={() => select(selected ? null : part.id)} title={selected ? "Os pedidos valem para esta parte" : "Escolher: “ela”, nos pedidos, passa a ser esta parte"}>
          <span className="faixa-icone"><Icon name={FAMILY_ICON[family]} size={22} /></span>
          <span className="faixa-titulo"><strong>{part.name}</strong><small>{waiting ? <><span className="so-largo">entra </span>na próxima volta</> : `${INSTRUMENT_LABELS[part.instrument]}${part.muted ? " · mudo" : part.solo ? " · solo" : silent ? " · fora do solo" : ""}`}</small></span>
        </button>
        <div className="faixa-controles">
          <button type="button" className="botao pequeno" aria-pressed={part.muted} onClick={() => void mix({ muted: !part.muted })} aria-label={`Silenciar ${part.name}`} title={part.muted ? "Voltar a ouvir" : "Silenciar"}><Icon name={part.muted ? "muted" : "sound"} size={18} /></button>
          <button type="button" className="botao pequeno" aria-pressed={part.solo} onClick={() => void mix({ solo: !part.solo })} aria-label={`Ouvir só ${part.name}`} title={part.solo ? "Sair do solo" : "Ouvir só esta parte"}><Icon name="solo" size={18} /></button>
          <Slider label={`Volume de ${part.name}`} hideLabel value={part.volumeDb} min={-40} max={6} step={1} format={decibels} onPreview={(volumeDb) => currentEngine()?.preview(part.id, { volumeDb })} onCommit={(volume_db) => mix({ volume_db })} />
          <button type="button" className="botao pequeno abrir" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)} aria-label={`Som de ${part.name}`} title="Som e notas"><Icon name="chevron" size={18} /></button>
        </div>
      </div>
      <div className="faixa-notas" role="img" aria-label={drums ? count(part.hits.length, "batida", "batidas") : `${count(part.notes.length, "nota", "notas")}: ${part.notes.slice(0, 12).map((n) => noteLabel(n.pitch)).join(", ")}${part.notes.length > 12 ? "…" : ""}`}>
        {drums ? <DrumGrid hits={part.hits} beats={beats} landed={landed} /> : <NoteRoll notes={part.notes} beats={beats} landed={landed} />}
      </div>
      {open && (
        <div className="faixa-som" id={panel}>
          <Slider label="Escuro" value={part.darkness} min={0} max={1} step={0.05} format={percent} onPreview={(darkness) => currentEngine()?.preview(part.id, { darkness })} onCommit={(darkness) => mix({ darkness })} />
          <Slider label="Reverb" value={part.reverb} min={0} max={1} step={0.05} format={percent} onPreview={(reverb) => currentEngine()?.preview(part.id, { reverb })} onCommit={(reverb) => mix({ reverb })} />
          <Slider label="Eco" value={part.echo} min={0} max={1} step={0.05} format={percent} onPreview={(echo) => currentEngine()?.preview(part.id, { echo })} onCommit={(echo) => mix({ echo })} />
          {part.repeatBars && <p className="faixa-repete">A frase se repete a cada {part.repeatBars === 1 ? "compasso" : `${part.repeatBars} compassos`}: mudar uma nota muda todas as repetições.</p>}
          <div className="faixa-acoes">
            {!drums && (
              <>
                <label className="campo"><span className="oculto">Instrumento de {part.name}</span>
                  <select value={part.instrument} onChange={(e) => void command("set_instrument", { part_id: part.id, instrument: e.target.value })}>
                    {INSTRUMENTS.filter((i) => i !== "drum_kit").map((i) => <option key={i} value={i}>{INSTRUMENT_LABELS[i]}</option>)}
                  </select>
                </label>
                <button type="button" className="botao com-texto" onClick={() => edit({ operation: "transpose", semitones: -12 })}>Oitava abaixo</button>
                <button type="button" className="botao com-texto" onClick={() => edit({ operation: "transpose", semitones: 12 })}>Oitava acima</button>
              </>
            )}
            {phrase > 0 && phrase < song.loopBars && <button type="button" className="botao com-texto" onClick={() => edit({ operation: "repeat", repeat_bars: phrase })}>Repetir no loop</button>}
            <button type="button" className="botao com-texto" onClick={() => edit({ operation: "quantize", step_beats: 0.25, strength: 1 })}>Firmar no tempo</button>
            <button type="button" className="botao com-texto apagar" onClick={() => void command("remove_part", { part_id: part.id })}><Icon name="trash" size={18} />Apagar</button>
          </div>
        </div>
      )}
    </li>
  );
}
