import { useEffect, useRef } from "react";
import { useStudio, type LogEntry } from "../state/studio.ts";
import { seconds } from "../ui/instruments.ts";

export function Conversation() {
  const log = useStudio((s) => s.log);
  const thinking = useStudio((s) => s.thinking);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [log.length, thinking]);
  if (log.length === 0 && !thinking) return null;
  return (
    <aside className="conversa" aria-label="Pedidos">
      <h2>Pedidos</h2>
      <ol ref={list} role="log" aria-live="polite" tabIndex={0}>
        {log.map((entry) => <Entry key={entry.id} entry={entry} />)}
        {thinking && <li className="pensando">Pensando…</li>}
      </ol>
    </aside>
  );
}

function Entry({ entry }: { entry: LogEntry }) {
  const asked = entry.asked ? `“${entry.asked}”` : "Você falou";
  const details = entry.actions.filter((a) => a.message && !entry.say.includes(a.message));
  return (
    <li data-falhou={entry.failed ? "sim" : undefined}>
      <p className="pedido">{asked}{entry.sang && <span className="com-canto"> com o seu canto</span>}</p>
      <p className="resposta">{entry.failed && <span className="oculto">Erro: </span>}{entry.say}</p>
      {details.length > 0 && <ul>{details.map((a, i) => <li key={i}>{a.ok ? "" : "Não deu: "}{a.message}</li>)}</ul>}
      {entry.question && <p className="pergunta">{entry.question}</p>}
      {entry.latencyMs !== null && <p className="tempo">{seconds(entry.latencyMs)}{entry.brain === "helium" ? " com o Helium" : ""}</p>}
    </li>
  );
}
