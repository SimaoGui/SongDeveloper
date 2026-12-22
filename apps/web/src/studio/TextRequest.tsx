import { useEffect, useRef, useState, type FormEvent } from "react";
import { ask } from "../state/request.ts";
import { useStudio } from "../state/studio.ts";
import { Icon } from "../ui/icons.tsx";

export function TextRequest({ busy, off }: { busy: boolean; off: boolean }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const thinking = useStudio((s) => s.thinking);
  /** Enter enquanto o pedido anterior ainda está sendo feito: este vai logo depois, sem precisar de outro Enter. */
  const [queued, setQueued] = useState(false);
  useEffect(() => {
    if (!queued || thinking) return;
    setQueued(false);
    void send();
  });

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (thinking && !busy && text.trim()) setQueued(true); else void send();
  }
  async function send(): Promise<void> {
    const typed = text.trim();
    if (!typed || off || busy) return;
    // O botão de enviar some com a caixa vazia; no toque, a caixa abriria o teclado da tela.
    if (!matchMedia("(pointer: coarse)").matches && document.activeElement?.closest(".escrever")) input.current?.focus();
    setText("");
    // Se falhar, a frase volta para a pessoa não precisar escrever de novo.
    if (!(await ask({ text: typed }))) setText((now) => now || typed);
    // No toque, o teclado da tela taparia o que acabou de mudar.
    else if (matchMedia("(pointer: coarse)").matches) input.current?.blur();
  }

  return (
    <form className="escrever" onSubmit={submit}>
      <label className="oculto" htmlFor="pedido">Escreva um pedido</label>
      <input
        id="pedido" ref={input} type="text" value={text} readOnly={busy} maxLength={2000} autoComplete="off" enterKeyHint="send" placeholder="Ou escreva um pedido"
        onChange={(e) => { setText(e.target.value); setQueued(false); }}
      />
      <span className="oculto" role="status">{queued && "Este pedido vai assim que o atual terminar."}</span>
      <button
        type="submit" className="bt so-ic" aria-label="Enviar pedido" disabled={!text.trim()} data-fila={queued ? "sim" : undefined}
        aria-disabled={(off && !thinking) || busy || undefined} title={queued ? "Vai assim que o pedido atual terminar" : "Enviar"}
      ><Icon name="raise" /></button>
    </form>
  );
}
