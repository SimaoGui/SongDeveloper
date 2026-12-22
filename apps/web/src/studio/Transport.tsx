import { BPM_RANGE, keyLabel, LOOP_BARS } from "@songdev/core";
import { useEffect, useRef, useState } from "react";
import { command, pause, play, restart, setMetronome, useStudio } from "../state/studio.ts";
import { useVoice } from "../state/voice.ts";
import { Icon } from "../ui/icons.tsx";
import { ALL_KEYS, hasKey } from "../ui/instruments.ts";
import { downloadLoop } from "./download.ts";
import { Settings } from "./Settings.tsx";

export function Transport() {
  const { song, playing, metronome, canUndo, canRedo } = useStudio();
  // Mudar o andamento no meio de uma gravação estragaria o alinhamento.
  const busy = useVoice((s) => s.step !== "idle");
  const [rendering, setRendering] = useState(false);
  const settings = useRef<HTMLDialogElement>(null);
  const bar = (n: number) => `${n} ${n === 1 ? "compasso" : "compassos"}`;

  return (
    <div className="transporte" role="group" aria-label="Controles da música">
      <div className="grupo">
        <button type="button" className="botao tocar" disabled={busy} onClick={() => (playing ? pause() : void play())} aria-label={playing ? "Pausar" : "Tocar"} title={playing ? "Pausar" : "Tocar"}>
          <Icon name={playing ? "pause" : "play"} size={24} />
        </button>
        <button type="button" className="botao" disabled={busy} onClick={() => void restart()} aria-label="Voltar ao começo" title="Voltar ao começo"><Icon name="restart" /></button>
        <button type="button" className="botao" aria-pressed={metronome} onClick={() => setMetronome(!metronome)} aria-label="Metrônomo" title={metronome ? "Desligar o metrônomo" : "Ligar o metrônomo"}><Icon name="metronome" /></button>
      </div>
      <div className="grupo">
        <Bpm value={song.bpm} disabled={busy} />
        <label className="campo">
          <span className="oculto">Tom</span>
          <select value={hasKey(song) ? `${song.key.tonic}/${song.key.mode}` : ""} disabled={busy} onChange={(e) => { const [tonic, mode] = e.target.value.split("/"); void command("set_song", { key: { tonic, mode } }); }}>
            {!hasKey(song) && <option value="" disabled>Tom a definir</option>}
            {ALL_KEYS.map((key) => <option key={keyLabel(key)} value={`${key.tonic}/${key.mode}`}>{keyLabel(key)}</option>)}
          </select>
        </label>
        <label className="campo">
          <span className="oculto">Tamanho do loop</span>
          <select value={song.loopBars} disabled={busy} onChange={(e) => void command("set_song", { loop_bars: Number(e.target.value) })}>
            {LOOP_BARS.map((n) => <option key={n} value={n}>{bar(n)}</option>)}
          </select>
        </label>
      </div>
      <div className="grupo">
        <button type="button" className="botao" disabled={!canUndo || busy} onClick={() => void command("history", { action: "undo" })} aria-label="Desfazer" title="Desfazer"><Icon name="undo" /></button>
        <button type="button" className="botao" disabled={!canRedo || busy} onClick={() => void command("history", { action: "redo" })} aria-label="Refazer" title="Refazer"><Icon name="redo" /></button>
        <button
          type="button" className="botao com-texto" disabled={song.parts.length === 0 || rendering || busy} title="Baixar uma volta do loop, pronta para repetir sem emenda"
          onClick={async () => { setRendering(true); await downloadLoop(); setRendering(false); }}
        ><Icon name="download" /><span>{rendering ? "Gerando…" : "WAV"}</span></button>
        <button type="button" className="botao" onClick={() => settings.current?.showModal()} aria-label="Ajustes" title="Ajustes"><Icon name="settings" /></button>
      </div>
      <Status />
      <Settings ref={settings} />
    </div>
  );
}

function Status() {
  const { health, status } = useStudio();
  if (status === "unreachable") return <p className="situacao falha"><span className="luz" />Servidor desligado</p>;
  if (!health) return null;
  return health.brain === "helium"
    ? <p className="situacao ligada" title={health.model ?? undefined}><span className="luz" />Helium ligado</p>
    : <p className="situacao" title="Sem a chave do Gemini, só pedidos simples por escrito funcionam."><span className="luz" />Modo sem chave</p>;
}

function Bpm({ value, disabled }: { value: number; disabled: boolean }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const bpm = Math.round(Math.min(BPM_RANGE.max, Math.max(BPM_RANGE.min, Number(text.replace(",", ".")))));
    if (!Number.isFinite(bpm) || bpm === value) { setText(String(value)); return; }
    setText(String(bpm));
    void command("set_song", { bpm }).then((ok) => { if (!ok) setText(String(value)); });
  };
  return (
    <label className="campo bpm">
      <input
        type="number" inputMode="numeric" min={BPM_RANGE.min} max={BPM_RANGE.max} value={text} disabled={disabled}
        onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} aria-label="Andamento em batidas por minuto"
      />
      <span aria-hidden="true">BPM</span>
    </label>
  );
}
