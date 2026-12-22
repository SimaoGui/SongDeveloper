import { useEffect, useRef } from "react";
import { useStudio, type LogEntry } from "../state/studio.ts";

export function RequestsPanel() {
  const log = useStudio((s) => s.log);
  const thinking = useStudio((s) => s.thinking);
  const list = useRef<HTMLOListElement>(null);
  // O mais novo fica embaixo, perto de onde se pede.
  useEffect(() => { const body = list.current?.parentElement; body?.scrollTo(0, body.scrollHeight); }, [log.length, thinking]);
  return (
    <ol className="pedidos" ref={list}>
      {log.map((entry) => <Entry key={entry.id} entry={entry} />)}
      {thinking && <li className="quieto">Pensando</li>}
    </ol>
  );
}

const seconds = (ms: number): string => `${(ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`;

function Entry({ entry: { asked, sang, say, actions, question, failed, latencyMs, brain } }: { entry: LogEntry }) {
  const details = actions.filter((a) => a.message && !say.includes(a.message));
  return (
    <li title={latencyMs !== null && brain === "helium" ? `O Helium respondeu em ${seconds(latencyMs)}` : undefined}>
      <p className="fala">{asked ? `“${asked}”` : "Você falou"} {sang && <b>com o seu canto</b>}</p>
      <p className="resposta">{failed && <span className="oculto">Erro: </span>}{say}</p>
      {details.map((a, i) => <p key={i} className="quieto">{a.ok ? "" : "Não deu: "}{a.message}</p>)}
      {question && <p className="resposta">{question}</p>}
    </li>
  );
}
