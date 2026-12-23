import { LOOP_BARS } from "@songdev/core";
import { restart, setMetronome, useStudio } from "../state/studio.ts";
import { useVoice } from "../state/voice-state.ts";
import { Button } from "../ui/Button.tsx";
import { downloadProject } from "./download.ts";
import { pickFile } from "./open.ts";
import { redo, setBars, SongKey, Tempo, useDownload } from "./song-controls.tsx";
import { Switch } from "./Switch.tsx";

/** Os controles do topo que não cabem nele em telas menores. */
export function MusicPanel() {
  const { song, metronome, canRedo } = useStudio();
  const busy = useVoice((s) => s.step === "measuring");
  const { rendering, download } = useDownload();
  const silent = busy || song.parts.length === 0;
  return (
    <>
      <section>
        <div className="linha-campo"><span>Andamento</span><Tempo className="caixa" disabled={busy} /></div>
        <div className="linha-campo"><span>Tom</span><SongKey className="caixa" disabled={busy} /></div>
        <div className="linha-campo">
          <span>Compassos</span>
          <div className="seg" role="group" aria-label="Tamanho do loop">{LOOP_BARS.map((n) => <Button key={n} off={busy} aria-pressed={song.loopBars === n} onClick={() => setBars(n)}>{n}</Button>)}</div>
        </div>
        <Switch on={metronome} plain onChange={setMetronome}>Metrônomo</Switch>
      </section>
      <div className="botoes">
        <Button className="bt cheio" off={silent} onClick={() => void restart()}>Voltar ao começo</Button>
        <Button className="bt cheio" off={busy || !canRedo} onClick={redo}>Refazer</Button>
        <Button className="bt cheio" off={silent || rendering} onClick={() => void download()}>{rendering ? "Gerando" : "Baixar WAV"}</Button>
        <Button className="bt cheio" off={silent} onClick={downloadProject}>Baixar projeto</Button>
        <Button className="bt cheio" off={busy} onClick={pickFile}>Abrir</Button>
      </div>
    </>
  );
}
