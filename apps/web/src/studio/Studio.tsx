import { BEATS_PER_BAR, loopBeats } from "@songdev/core";
import { useEffect, useRef } from "react";
import { currentEngine } from "../state/audio.ts";
import { usePanel } from "../state/panel.ts";
import { playheadBeat, playheadTurn } from "../state/playhead.ts";
import { useStudio } from "../state/studio.ts";
import { isListening, viewOf } from "../state/view.ts";
import { useVoice } from "../state/voice-state.ts";
import { useFrame } from "../ui/hooks.ts";
import { Beginning } from "./Beginning.tsx";
import { Command } from "./Command.tsx";
import { CountIn } from "./CountIn.tsx";
import { Lanes } from "./Lanes.tsx";
import { Live } from "./Live.tsx";
import { NothingHeard } from "./NothingHeard.tsx";
import { useFileDrop } from "./open.ts";
import { Panel } from "./Panel.tsx";
import { Review } from "./Review.tsx";
import { TopBar } from "./TopBar.tsx";
import { useTalkKey } from "./useTalkKey.ts";

export function Studio() {
  const song = useStudio((s) => s.song);
  const loading = useStudio((s) => s.status === "loading");
  const { step, take } = useVoice();
  const panel = usePanel((s) => s.panel);
  const view = viewOf(step, take, song.parts.length > 0);
  const app = useRef<HTMLDivElement>(null);
  const beats = loopBeats(song);
  useTalkKey();
  const busy = view !== "comeco" && view !== "faixas";
  const dropping = useFileDrop(busy || loading);

  // Uma só posição para a tela inteira. É o CSS que move a agulha: o React só renderiza quando a seção muda.
  useFrame(() => {
    const engine = currentEngine();
    const root = app.current!, beat = playheadBeat(), turn = playheadTurn();
    const place = (name: string, value: number) => {
      const now = Math.min(1, Math.max(0, value)).toFixed(4);
      if (root.style.getPropertyValue(name) !== now) root.style.setProperty(name, now);
    };
    place("--agora", beat / beats);
    if (useStudio.getState().section !== turn.section) useStudio.setState({ section: turn.section });
    const section = turn.section === null ? undefined : song.sections?.find((s) => s.id === turn.section);
    if (section) {
      place("--na-secao", (turn.nth * beats + beat) / (section.bars * BEATS_PER_BAR));
      place("--fim", turn.beats / beats);
    }
    lightNotes(root, engine?.position()?.beat ?? null);
  });
  // Cada tela começa do alto.
  useEffect(() => { document.getElementById("conteudo")?.scrollTo(0, 0); }, [view]);

  return (
    <div className="app" ref={app} data-ouvindo={isListening(view) ? "sim" : undefined} data-soltar={dropping ? "sim" : undefined}>
      <TopBar busy={busy} />
      <main className="mesa" data-painel={panel ? "sim" : undefined}>
        <div className="palco" id="conteudo" tabIndex={-1}>
          {view === "comeco" && !loading && <Beginning />}
          {view === "faixas" && <Lanes />}
          {view === "contagem" && <CountIn />}
          {view === "canto" && <Live />}
          {view === "conferir" && <Review take={take!} />}
          {view === "nada" && <NothingHeard take={take!} />}
        </div>
        {panel && <Panel key={panel} panel={panel} />}
      </main>
      <Command view={view} />
    </div>
  );
}

/** Clareia as notas que estão soando. */
function lightNotes(root: HTMLElement, beat: number | null): void {
  for (const element of root.querySelectorAll<HTMLElement>("[data-ate]")) {
    const sounding = beat !== null && beat >= Number(element.dataset.de) && beat < Number(element.dataset.ate) ? "sim" : "nao";
    if (element.dataset.soa !== sounding) element.dataset.soa = sounding;
  }
}
