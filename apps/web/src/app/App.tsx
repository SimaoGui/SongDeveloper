import { useEffect, useRef } from "react";
import { Recordings } from "../gravacoes/Recordings.tsx";
import { closeMicrophone } from "../state/audio.ts";
import { followVisibility, loadStudio, pause } from "../state/studio.ts";
import { cancelVoice } from "../state/voice.ts";
import { Studio } from "../studio/Studio.tsx";
import { ConfirmDialog } from "../ui/Confirm.tsx";
import { useRoute } from "./route.ts";

export function App() {
  const route = useRoute();
  const first = useRef(true);
  useEffect(() => { void loadStudio(); return followVisibility(); }, []);
  useEffect(() => {
    document.title = route === "gravacoes" ? "Gravações · SongDeveloper" : "SongDeveloper";
    if (first.current) { first.current = false; return; }
    // Trocar de tela não pode deixar a música nem o microfone ligados na outra.
    cancelVoice();
    pause();
    closeMicrophone();
    document.getElementById("conteudo")?.focus();
  }, [route]);
  return (
    <>
      <a className="pular" href="#conteudo" onClick={(e) => { e.preventDefault(); document.getElementById("conteudo")?.focus(); }}>Ir para o conteúdo</a>
      {route === "gravacoes" ? <Recordings /> : <Studio />}
      <ConfirmDialog />
    </>
  );
}
