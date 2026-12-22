import { useEffect, useLayoutEffect, useRef } from "react";
import { Recordings } from "../gravacoes/Recordings.tsx";
import { closeMicrophone } from "../state/audio.ts";
import { useSettings, type Theme } from "../state/settings.ts";
import { followVisibility, loadStudio, pause } from "../state/studio.ts";
import { cancelVoice } from "../state/voice.ts";
import { Studio } from "../studio/Studio.tsx";
import { ConfirmDialog } from "../ui/Confirm.tsx";
import { useFocusKeeper } from "../ui/hooks.ts";
import { useRoute } from "./route.ts";

const BACKGROUND: Record<Theme, string> = { claro: "#ffffff", escuro: "#111215" };

export function App() {
  const route = useRoute();
  const theme = useSettings((s) => s.theme);
  const first = useRef(true), root = useRef<HTMLDivElement>(null);
  useFocusKeeper(root);
  useEffect(() => { void loadStudio(); return followVisibility(); }, []);
  // Fora do app só aparece a borda da página e a barra do navegador no celular.
  useLayoutEffect(() => {
    document.documentElement.dataset.tema = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BACKGROUND[theme]);
  }, [theme]);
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
    <div className="sd" data-tema={theme} ref={root}>
      <a className="pular" href="#conteudo" onClick={(e) => { e.preventDefault(); document.getElementById("conteudo")?.focus(); }}>Ir para o conteúdo</a>
      {route === "gravacoes" ? <Recordings /> : <Studio />}
      <ConfirmDialog />
    </div>
  );
}
