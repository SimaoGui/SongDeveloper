import { useEffect, useRef, useState } from "react";

interface Props {
  label: string;
  hideLabel?: boolean;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  /** Enquanto arrasta: só para ouvir. */
  onPreview?: (value: number) => void;
  /** Ao soltar: vai para o servidor. Devolve false se não deu certo. */
  onCommit: (value: number) => Promise<boolean> | void;
}

/** As setas do teclado geram um evento por toque; esperar um pouco evita encher o histórico. */
const SETTLE_MS = 250;

export function Slider({ label, hideLabel, value, min, max, step, format, onPreview, onCommit }: Props) {
  const [draft, setDraft] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const actions = useRef({ onPreview, onCommit, value });
  useEffect(() => { actions.current = { onPreview, onCommit, value }; });

  useEffect(() => {
    const element = input.current!;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // O "change" nativo só dispara ao soltar; o onChange do React dispara a cada movimento.
    const commit = async () => {
      timer = undefined;
      const next = Number(element.value);
      const { onCommit, onPreview, value } = actions.current;
      if (next !== value && (await onCommit(next)) === false) onPreview?.(value);
      setDraft(null);
    };
    const released = () => { clearTimeout(timer); timer = setTimeout(() => void commit(), SETTLE_MS); };
    element.addEventListener("change", released);
    return () => {
      element.removeEventListener("change", released);
      // Fechar o painel logo depois de soltar não pode perder a mudança.
      if (timer !== undefined) { clearTimeout(timer); void commit(); }
    };
  }, []);

  const shown = draft ?? value;
  return (
    <label className="controle">
      <span className={hideLabel ? "oculto" : "controle-nome"}>{label}</span>
      <input
        ref={input} type="range" min={min} max={max} step={step} value={shown} aria-valuetext={format(shown)}
        style={{ "--cheio": `${((shown - min) / (max - min)) * 100}%` }}
        onChange={(e) => { const next = Number(e.target.value); setDraft(next); onPreview?.(next); }}
      />
      <output className="controle-valor">{format(shown)}</output>
    </label>
  );
}
