import { hasKey, LOOP_BARS } from "@songdev/core";
import { togglePanel, usePanel } from "../state/panel.ts";
import { pause, play, restart, setMetronome, useStudio } from "../state/studio.ts";
import { useVoice } from "../state/voice-state.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { bars, shortKey } from "../ui/instruments.ts";
import { Brand } from "./Brand.tsx";
import { pickWav } from "./open.ts";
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
        <Button className="bt so-ic so-largo" aria-label="Voltar ao começo" title="Voltar ao começo" off={silent} onClick={() => void restart()}><Icon name="restart" /></Button>
        <Button className="tocar" aria-label={name} title={name} off={silent} onClick={() => (playing ? pause() : void play())}><Icon name={playing && !singing ? "pause" : "play"} /></Button>
        <button type="button" className="bt so-ic so-largo" aria-label="Metrônomo" title={metronome ? "Desligar o metrônomo" : "Ligar o metrônomo"} aria-pressed={metronome} onClick={() => setMetronome(!metronome)}><Icon name="metronome" /></button>
        <hr className="so-largo" />
        <Tempo className="so-largo" disabled={busy} />
        <SongKey className="so-largo" disabled={busy} />
        <label className="campo so-largo">
          <span className="oculto">Tamanho do loop</span>
          <select value={song.loopBars} disabled={busy} onChange={(e) => setBars(Number(e.target.value))}>{LOOP_BARS.map((n) => <option key={n} value={n}>{bars(n)}</option>)}</select>
          <Icon name="down" />
        </label>
        <Button className="bt resumo num" title="Andamento, tom e tamanho" aria-pressed={panel === "musica"} off={busy} onClick={() => togglePanel("musica")}>{song.bpm} · {hasKey(song) ? shortKey(song.key) : "sem tom"}</Button>
      </div>
      <div className="acoes">
        <Button className="bt so-ic" aria-label="Desfazer" title="Desfazer" off={busy || !canUndo} onClick={undo}><Icon name="undo" /></Button>
        <Button className="bt so-ic so-largo" aria-label="Refazer" title="Refazer" off={busy || !canRedo} onClick={redo}><Icon name="redo" /></Button>
        <Button className="bt so-ic so-largo" aria-label="Abrir WAV" title="Abrir um WAV baixado daqui, com as partes para editar" off={busy} onClick={pickWav}><Icon name="open" /></Button>
        <Button className="bt so-largo" aria-label={rendering ? "Gerando" : "Baixar WAV"} title="Baixar uma volta do loop, pronta para repetir sem emenda" off={silent || rendering} onClick={() => void download()}><Icon name="download" /><span className="baixar">{rendering ? "Gerando" : "Baixar WAV"}</span></Button>
        <Button className="bt so-ic" aria-label="Ajustes" title="Ajustes" aria-pressed={panel === "ajustes"} off={singing} onClick={() => togglePanel("ajustes")}><Icon name="settings" /></Button>
      </div>
    </header>
  );
}
