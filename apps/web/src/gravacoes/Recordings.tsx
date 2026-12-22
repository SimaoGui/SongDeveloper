import { SAMPLES, type Sample } from "@songdev/phase0";
import { useEffect } from "react";
import { Brand } from "../app/Brand.tsx";
import { Icon } from "../ui/icons.tsx";
import { choose, closeRecordings, openRecordings, useRecorder } from "./recorder.ts";
import { SamplePanel } from "./SamplePanel.tsx";
import { KIND_LABELS, KINDS } from "./script.ts";

const nameOf = (s: Sample) => (s.kind === "pedido" ? s.phrase : s.title);

/** Fase 0: gravações guiadas para medir se a voz vira nota com precisão. */
export function Recordings() {
  const { samples, current, recorded, step, problem } = useRecorder();
  useEffect(() => { void openRecordings(SAMPLES); return closeRecordings; }, []);
  const done = samples.filter((s) => recorded.has(s.id)).length;
  const loading = step === "loading";
  const complete = !loading && done === samples.length;

  return (
    <div className="gravacoes">
      <header className="topo"><Brand /></header>
      <main id="conteudo" tabIndex={-1}>
        <div className="gravacoes-topo">
          <h1>Gravações de teste</h1>
          <p>{complete ? "Tudo gravado. Obrigado! Dá para refazer qualquer uma." : "Servem para medir se a sua voz vira a nota certa. Use fone, em um lugar quieto. Pode parar e continuar depois."}</p>
          <div className="progresso">
            <progress max={samples.length || 1} value={loading ? 0 : done} aria-label="Gravações prontas" />
            <span>{loading ? "…" : `${done} de ${samples.length}`}</span>
          </div>
        </div>
        <nav className="roteiro" aria-label="Lista de gravações">
          {KINDS.map((kind) => {
            const items = samples.filter((s) => s.kind === kind);
            return (
              <section key={kind}>
                <h2>{KIND_LABELS[kind]} <span>{items.filter((s) => recorded.has(s.id)).length}/{items.length}</span></h2>
                <ol>
                  {items.map((s, i) => (
                    <li key={s.id}>
                      <button type="button" aria-current={current?.id === s.id ? "true" : undefined} data-gravada={recorded.has(s.id) ? "sim" : undefined} disabled={step === "saving" || loading} onClick={() => void choose(s)} aria-label={`${i + 1}. ${nameOf(s)}${recorded.has(s.id) ? " (gravada)" : ""}`} title={nameOf(s)}>
                        {recorded.has(s.id) ? <Icon name="check" size={18} /> : i + 1}
                      </button>
                    </li>
                  ))}
                </ol>
              </section>
            );
          })}
        </nav>
        {loading && (
          <div className="amostra" role="status">
            <h2>Buscando o que já foi gravado…</h2>
            {problem && <p className="aviso"><span>{problem} Sem essa lista, gravar poderia apagar uma gravação pronta. Tento de novo sozinho.</span></p>}
          </div>
        )}
        {current && !loading && <SamplePanel key={current.id} sample={current} again={recorded.has(current.id)} />}
      </main>
    </div>
  );
}
