import { SAMPLES, type Sample } from "@songdev/phase0";
import { useEffect } from "react";
import { Brand } from "../studio/Brand.tsx";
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
  const listening = step === "opening" || step === "counting" || step === "recording";

  return (
    <div className="app gravar" data-ouvindo={listening ? "sim" : undefined}>
      <header className="topo"><Brand /><div /><div className="acoes"><a className="bt" href="#/"><Icon name="back" />Voltar ao estúdio</a></div></header>
      <main className="gravar-mesa" id="conteudo" tabIndex={-1}>
        <section className="gravar-lista">
          <h1>Gravações de teste</h1>
          <p className="quieto">{complete ? "Tudo gravado. Obrigado! Dá para refazer qualquer uma." : "Medem se a sua voz vira a nota certa. Use fone, em um lugar quieto. Pode parar e continuar depois."}</p>
          <div className="gravar-progresso"><progress max={samples.length || 1} value={loading ? 0 : done} aria-label="Gravações prontas" /><span className="num">{loading ? "…" : `${done} de ${samples.length}`}</span></div>
          <nav aria-label="Lista de gravações">
            {KINDS.map((kind) => {
              const items = samples.filter((s) => s.kind === kind);
              return (
                <div key={kind} className="gravar-grupo">
                  <h3>{KIND_LABELS[kind]} <span className="quieto num">{items.filter((s) => recorded.has(s.id)).length} de {items.length}</span></h3>
                  <ol>
                    {items.map((s, i) => (
                      <li key={s.id}>
                        <button
                          type="button" className="num" aria-current={current?.id === s.id ? "true" : undefined} data-pronta={recorded.has(s.id) ? "sim" : undefined} disabled={step === "saving" || loading}
                          onClick={() => void choose(s)} aria-label={`${i + 1}. ${nameOf(s)}${recorded.has(s.id) ? ", gravada" : ""}`} title={nameOf(s)}
                        >{i + 1}</button>
                      </li>
                    ))}
                  </ol>
                </div>
              );
            })}
          </nav>
        </section>
        {loading && (
          <section className="gravar-atual" role="status">
            <div className="conferir-topo"><h2>Buscando o que já foi gravado</h2></div>
            {problem && <div className="aviso"><Icon name="warning" /><p>{problem} Sem essa lista, gravar poderia apagar uma gravação pronta. Tento de novo sozinho.</p></div>}
          </section>
        )}
        {current && !loading && <SamplePanel key={current.id} sample={current} again={recorded.has(current.id)} />}
      </main>
    </div>
  );
}
