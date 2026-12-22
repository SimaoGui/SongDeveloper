import { useState, type RefObject } from "react";
import { LATENCY_RANGE, useSettings } from "../state/settings.ts";
import { measureLatency } from "../state/calibrate.ts";
import { setSampledSounds } from "../state/samples.ts";
import { useStudio, type SamplesState } from "../state/studio.ts";
import { errorText } from "../api/client.ts";
import { Icon } from "../ui/icons.tsx";
import { NumberField } from "../ui/NumberField.tsx";

const SAMPLES_TEXT: Record<SamplesState, string> = {
  off: "Troca piano, teclado, cordas e baixos por gravações de instrumentos reais, baixadas da internet.",
  loading: "Baixando os sons. Enquanto isso, tocam os sintetizadores.",
  on: "Tocando com gravações de instrumentos reais.",
  failed: "Não carregou. A música continua com os sintetizadores.",
};

export function Settings({ ref }: { ref: RefObject<HTMLDialogElement | null> }) {
  const samples = useStudio((s) => s.samples);
  const latencyMs = useSettings((s) => s.latencyMs);
  const setLatency = (value: number) => useSettings.setState({ latencyMs: Math.min(LATENCY_RANGE.max, Math.max(LATENCY_RANGE.min, Math.round(value))) });
  const [test, setTest] = useState<{ running: boolean; text: string | null }>({ running: false, text: null });

  async function measure(): Promise<void> {
    setTest({ running: true, text: "Ouvindo os cliques…" });
    try {
      const result = await measureLatency();
      if (result === null) setTest({ running: false, text: "Não ouvi os cliques pelo microfone. Aumente o volume das caixas e tente de novo." });
      else { setLatency(result); setTest({ running: false, text: `Pronto: ajuste de ${result} ms.` }); }
    } catch (error) { setTest({ running: false, text: errorText(error) }); }
  }

  return (
    <dialog ref={ref} className="ajustes" aria-labelledby="ajustes-titulo" onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="ajustes-corpo">
        <header>
          <h2 id="ajustes-titulo">Ajustes</h2>
          <button type="button" className="botao" onClick={() => ref.current?.close()} aria-label="Fechar"><Icon name="close" /></button>
        </header>
        <label className="chave">
          <input type="checkbox" role="switch" checked={samples === "on" || samples === "loading"} onChange={(e) => void setSampledSounds(e.target.checked)} />
          <span><strong>Sons gravados</strong><small role="status">{SAMPLES_TEXT[samples]}</small></span>
        </label>
        <div className="atraso">
          <label htmlFor="atraso-ms"><strong>Ajuste de atraso</strong></label>
          <span className="campo">
            <NumberField id="atraso-ms" value={latencyMs} min={LATENCY_RANGE.min} max={LATENCY_RANGE.max} step={5} onCommit={setLatency} />
            <span>ms</span>
          </span>
          <small>Se o que você canta entra atrasado no loop, aumente. Se entra adiantado, diminua.</small>
          <button type="button" className="botao com-texto" disabled={test.running} onClick={() => void measure()}>Medir sozinho</button>
          <small role="status">{test.text ?? "Tire o fone e deixe o som sair pelas caixas: o microfone ouve quatro cliques."}</small>
        </div>
      </div>
    </dialog>
  );
}
