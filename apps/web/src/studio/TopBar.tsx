import { LOOP_BARS } from "@songdev/core";
import { togglePanel, usePanel } from "../state/panel.ts";
import { pause, play, restart, setMetronome, useStudio } from "../state/studio.ts";
import { useVoice } from "../state/voice-state.ts";
import { Icon } from "../ui/icons.tsx";
import { bars, hasKey, shortKey } from "../ui/instruments.ts";
import { Brand } from "./Brand.tsx";
import { redo, setBars, SongKey, Tempo, undo, useDownload } from "./song-controls.tsx";

/** `busy`: a tela é do canto. Mexer no andamento ou no som estragaria o alinhamento; só o metrônomo continua. */
export function TopBar({ busy: singing }: { busy: boolean }) {
  const { song, playing, metronome, canUndo, canRedo } = useStudio();
  const panel = usePanel((s) => s.panel);
  // A medida do atraso acontece nos Ajustes, e a música não pode tocar por cima dos cliques.
  const busy = useVoice((s) => s.step === "measuring") || singing;
  const { rendering, download } = useDownload();
  const silent = busy || song.parts.length === 0;
  const name = playing && !singing ? "Pausar" : "Tocar";

  return (
    <header className="topo">
      <Brand />
      <div className="transporte" role="group" aria-label="Controles da música">
        <button type="button" className="bt so-ic so-largo" aria-label="Voltar ao começo" title="Voltar ao começo" disabled={silent} onClick={() => void restart()}><Icon name="restart" /></button>
        <button type="button" className="tocar" aria-label={name} title={name} disabled={silent} onClick={() => (playing ? pause() : void play())}><Icon name={playing && !singing ? "pause" : "play"} /></button>
        <button type="button" className="bt so-ic so-largo" aria-label="Metrônomo" title={metronome ? "Desligar o metrônomo" : "Ligar o metrônomo"} aria-pressed={metronome} onClick={() => setMetronome(!metronome)}><Icon name="metronome" /></button>
        <hr className="so-largo" />
        <Tempo className="so-largo" disabled={busy} />
        <SongKey className="so-largo" disabled={busy} />
        <label className="campo so-largo">
          <span className="oculto">Tamanho do loop</span>
          <select value={song.loopBars} disabled={busy} onChange={(e) => setBars(Number(e.target.value))}>{LOOP_BARS.map((n) => <option key={n} value={n}>{bars(n)}</option>)}</select>
          <Icon name="down" />
        </label>
        <button type="button" className="bt resumo num" title="Andamento, tom e tamanho" aria-pressed={panel === "musica"} disabled={busy} onClick={() => togglePanel("musica")}>{song.bpm} · {hasKey(song) ? shortKey(song.key) : "sem tom"}</button>
      </div>
      <div className="acoes">
        <button type="button" className="bt so-ic" aria-label="Desfazer" title="Desfazer" disabled={busy || !canUndo} onClick={undo}><Icon name="undo" /></button>
        <button type="button" className="bt so-ic so-largo" aria-label="Refazer" title="Refazer" disabled={busy || !canRedo} onClick={redo}><Icon name="redo" /></button>
        <button type="button" className="bt so-largo" title="Baixar uma volta do loop, pronta para repetir sem emenda" disabled={silent || rendering} onClick={() => void download()}><Icon name="download" />{rendering ? "Gerando" : "Baixar WAV"}</button>
        <button type="button" className="bt so-ic" aria-label="Ajustes" title="Ajustes" aria-pressed={panel === "ajustes"} disabled={singing} onClick={() => togglePanel("ajustes")}><Icon name="settings" /></button>
      </div>
    </header>
  );
}
