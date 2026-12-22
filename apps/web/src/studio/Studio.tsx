import { useEffect, useRef } from "react";
import { loopBeats } from "@songdev/core";
import { Brand } from "../app/Brand.tsx";
import { currentEngine } from "../state/audio.ts";
import { useStudio } from "../state/studio.ts";
import { useFrame } from "../ui/hooks.ts";
import { Conversation } from "./Conversation.tsx";
import { Dock } from "./Dock.tsx";
import { EmptyState } from "./EmptyState.tsx";
import { Lane } from "./Lane.tsx";
import { Stage } from "./Stage.tsx";
import { TakeReview } from "./TakeReview.tsx";
import { Transport } from "./Transport.tsx";
import { useTalkKey } from "./useTalkKey.ts";

export function Studio() {
  const song = useStudio((s) => s.song);
  const status = useStudio((s) => s.status);
  const timeline = useRef<HTMLDivElement>(null);
  const beats = loopBeats(song);
  useTalkKey();

  // Uma só posição para o palco e todas as faixas.
  useFrame(() => {
    const engine = currentEngine();
    const beat = engine?.position()?.beat ?? engine?.restingBeat ?? 0;
    timeline.current?.style.setProperty("--agora", String(Math.min(1, Math.max(0, beat / beats))));
  });
  useEffect(() => { document.documentElement.style.setProperty("--batidas", String(beats)); }, [beats]);

  return (
    <div className="estudio">
      <header className="topo"><Brand /><Transport /></header>
      <main id="conteudo" tabIndex={-1} className="mesa">
        <h1 className="oculto">Estúdio</h1>
        <div className="linha-do-tempo" ref={timeline}>
          <Stage />
          <TakeReview />
          {song.parts.length > 0
            ? <ul className="faixas" aria-label="Partes da música">{song.parts.map((part) => <Lane key={part.id} part={part} />)}</ul>
            : status !== "loading" && <EmptyState />}
        </div>
        <Conversation />
      </main>
      <Dock />
    </div>
  );
}
