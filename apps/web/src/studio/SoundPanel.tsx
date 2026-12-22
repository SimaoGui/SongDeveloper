import { INSTRUMENT_LABELS, INSTRUMENTS, loopBeats, phraseBars, TIMBRES, type InstrumentId, type Part } from "@songdev/core";
import { TIMBRE_WAVES } from "../audio/timbre-waves.ts";
import { currentEngine } from "../state/audio.ts";
import { toggleVoice, useHiddenVoices } from "../state/panel.ts";
import { command, useStudio } from "../state/studio.ts";
import { hearTimbre, useTimbre } from "../state/timbre.ts";
import { Icon } from "../ui/icons.tsx";
import { bars, capital } from "../ui/instruments.ts";
import { Slider } from "../ui/Slider.tsx";
import { Switch } from "./Switch.tsx";

const percent = (v: number) => `${Math.round(v * 100)}%`;
const decibels = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v))} dB`;
const MELODIC = INSTRUMENTS.filter((id) => id !== "drum_kit");

/** Tudo o que muda o som de uma parte. */
export function SoundPanel({ part }: { part: Part }) {
  const { timbre, options, choose } = useTimbre(part);
  const drums = part.instrument === "drum_kit";
  // Um controle solto no instante em que a parte é apagada não tem mais o que mudar.
  const mix = async (change: Record<string, unknown>) => useStudio.getState().song.parts.some((p) => p.id === part.id) && command("mix_part", { part_id: part.id, ...change });
  const preview = (change: Partial<Record<"volumeDb" | "darkness" | "reverb" | "echo", number>>) => currentEngine()?.preview(part.id, change);
  async function setInstrument(instrument: InstrumentId): Promise<void> {
    if (instrument !== part.instrument && (await command("set_instrument", { part_id: part.id, instrument }))) await hearTimbre(part.id);
  }

  return (
    <>
      {!drums && (
        <section>
          <h3>Instrumento</h3>
          <div className="fichas">{MELODIC.map((id) => <button key={id} type="button" aria-pressed={part.instrument === id} onClick={() => void setInstrument(id)}>{capital(INSTRUMENT_LABELS[id])}</button>)}</div>
        </section>
      )}
      <section>
        <h3>Timbre</h3>
        <ul className="timbres">
          {options.map((id) => (
            <li key={id}>
              <button type="button" className="timbre" aria-pressed={timbre === id} onClick={() => void choose(id)}>
                <svg className="onda-som" viewBox="0 0 64 32" aria-hidden="true"><path d={TIMBRE_WAVES[id]} /></svg><strong>{capital(TIMBRES[id].label)}</strong>{timbre === id && <Icon name="check" />}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>Mistura</h3>
        <Slider label="Volume" value={part.volumeDb} min={-40} max={6} step={1} format={decibels} onPreview={(volumeDb) => preview({ volumeDb })} onCommit={(volume_db) => mix({ volume_db })} />
        {/* A música guarda o quanto o som é escuro; na tela a régua sobe com o brilho. */}
        <Slider label="Brilho" value={bright(part.darkness)} min={0} max={1} step={0.05} format={percent} onPreview={(v) => preview({ darkness: bright(v) })} onCommit={(v) => mix({ darkness: bright(v) })} />
        <Slider label="Reverb" value={part.reverb} min={0} max={1} step={0.05} format={percent} onPreview={(reverb) => preview({ reverb })} onCommit={(reverb) => mix({ reverb })} />
        <Slider label="Eco" value={part.echo} min={0} max={1} step={0.05} format={percent} onPreview={(echo) => preview({ echo })} onCommit={(echo) => mix({ echo })} />
      </section>
      <PartActions part={part} drums={drums} />
    </>
  );
}

/** Serve para os dois lados: brilho em escuro e escuro em brilho. */
const bright = (v: number): number => Math.round((1 - v) * 100) / 100;

function PartActions({ part, drums }: { part: Part; drums: boolean }) {
  const song = useStudio((s) => s.song), { loopBars } = song;
  const voiceHidden = useHiddenVoices((s) => s.hidden.has(part.id));
  const phrase = phraseBars([...part.notes, ...part.hits], loopBeats(song));
  const edit = (change: Record<string, unknown>) => void command("edit_notes", { part_id: part.id, ...change });
  return (
    <section>
      <h3>Parte</h3>
      <Switch on={part.solo} onChange={(solo) => void command("mix_part", { part_id: part.id, solo })}>Ouvir só esta parte</Switch>
      {part.voice && <Switch on={!voiceHidden} onChange={() => toggleVoice(part.id)}>Mostrar o que eu cantei</Switch>}
      {part.repeatBars && <p className="quieto miudo">A frase se repete a cada {part.repeatBars === 1 ? "compasso" : bars(part.repeatBars)}: mudar uma nota muda todas as repetições.</p>}
      <div className="botoes parte-acoes">
        {!drums && (
          <>
            <button type="button" className="bt cheio pequeno" onClick={() => edit({ operation: "transpose", semitones: -12 })}>Oitava abaixo</button>
            <button type="button" className="bt cheio pequeno" onClick={() => edit({ operation: "transpose", semitones: 12 })}>Oitava acima</button>
          </>
        )}
        {phrase > 0 && phrase < loopBars && <button type="button" className="bt cheio pequeno" onClick={() => edit({ operation: "repeat", repeat_bars: phrase })}>Repetir no loop</button>}
        <button type="button" className="bt cheio pequeno" onClick={() => edit({ operation: "quantize", step_beats: 0.25, strength: 1 })}>Firmar no tempo</button>
        <button type="button" className="bt cheio pequeno" onClick={() => void command("remove_part", { part_id: part.id })}>Apagar a parte</button>
      </div>
    </section>
  );
}
