import { useState } from "react";
import { errorText } from "../api/client.ts";
import { measureLatency } from "../state/calibrate.ts";
import { LATENCY_RANGE, useSettings } from "../state/settings.ts";
import { useStudio } from "../state/studio.ts";
import { useVoice } from "../state/voice-state.ts";
import { Button } from "../ui/Button.tsx";
import { NumberField } from "../ui/NumberField.tsx";
import { Switch } from "./Switch.tsx";

const BRAIN = { helium: "Gemini Helium ligado.", offline: "Falta a chave do Gemini. Até lá, só pedidos simples por escrito funcionam." };

export function SettingsPanel() {
  const theme = useSettings((s) => s.theme);
  const health = useStudio((s) => s.health);
  return (
    <>
      <section>
        <h3>Aparência</h3>
        <div className="seg inteiro" role="group" aria-label="Aparência">
          <button type="button" aria-pressed={theme === "claro"} onClick={() => useSettings.setState({ theme: "claro" })}>Claro</button>
          <button type="button" aria-pressed={theme === "escuro"} onClick={() => useSettings.setState({ theme: "escuro" })}>Escuro</button>
        </div>
      </section>
      <Noise />
      <Latency />
      <section><h3>Inteligência</h3><p>{health ? BRAIN[health.brain] : "O servidor do SongDeveloper não está respondendo."}</p></section>
      <section>
        <h3>Testes de voz</h3>
        <p className="quieto miudo">Gravações que medem se o app acerta as notas da sua voz.</p>
        <a className="bt cheio" href="#/gravacoes">Abrir as gravações</a>
      </section>
      <section>
        <h3>Créditos</h3>
        <p className="quieto miudo">
          Instrumentos gravados: <a href={`${import.meta.env.BASE_URL}timbres/CREDITOS.txt`} target="_blank" rel="noreferrer">FluidR3 GM</a>, de Frank Wen, em MP3 por Benjamin Gleitzman.
          Licença <a href="https://creativecommons.org/licenses/by/3.0/us/" target="_blank" rel="noreferrer">CC BY 3.0</a>, com adaptações.
        </p>
        <p className="quieto miudo">
          Supressor de ruído: <a href={`${import.meta.env.BASE_URL}licencas/RNNOISE.txt`} target="_blank" rel="noreferrer">RNNoise</a>, de Jean-Marc Valin e da Xiph.Org, licença BSD.
        </p>
      </section>
    </>
  );
}

function Noise() {
  const denoise = useSettings((s) => s.denoise);
  return (
    <section>
      <Switch on={denoise} onChange={(on) => useSettings.setState({ denoise: on })}>Tirar o ruído do microfone</Switch>
      <p className="quieto miudo">Evita que ventilador, teclado e rua virem nota no seu canto. Desligue para tocar um instrumento perto do microfone.</p>
    </section>
  );
}

function Latency() {
  const latencyMs = useSettings((s) => s.latencyMs);
  const busy = useVoice((s) => s.step !== "idle");
  const [result, setResult] = useState<string | null>(null);
  const setLatency = (value: number) => useSettings.setState({ latencyMs: Math.min(LATENCY_RANGE.max, Math.max(LATENCY_RANGE.min, Math.round(value))) });

  async function measure(): Promise<void> {
    setResult("Ouvindo os cliques");
    try {
      const ms = await measureLatency();
      if (ms === null) setResult("Não ouvi os cliques pelo microfone. Aumente o volume das caixas e tente de novo.");
      else { setLatency(ms); setResult(`Pronto: ajuste de ${ms} ms.`); }
    } catch (error) { setResult(errorText(error)); }
  }

  return (
    <section>
      <h3>Atraso do microfone</h3>
      <p className="quieto miudo">Se o que você canta entra atrasado no loop, aumente. Se entra adiantado, diminua.</p>
      <div className="linha-campo">
        <label className="campo caixa"><NumberField label="Atraso do microfone em milissegundos" value={latencyMs} min={LATENCY_RANGE.min} max={LATENCY_RANGE.max} step={5} onCommit={setLatency} /><span className="quieto" aria-hidden="true">ms</span></label>
        <Button className="bt cheio" off={busy} onClick={() => void measure()}>Medir sozinho</Button>
      </div>
      <p className="quieto miudo" role="status">{result ?? "Tire o fone e deixe o som sair pelas caixas: o microfone ouve quatro cliques."}</p>
    </section>
  );
}
