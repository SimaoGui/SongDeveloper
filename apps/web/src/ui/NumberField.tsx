import { useEffect, useState } from "react";
import { readNumber, type Limits } from "./number.ts";

interface Props extends Limits {
  id?: string;
  label?: string;
  value: number;
  step?: number;
  disabled?: boolean;
  /** Devolve false se o valor não foi aceito. */
  onCommit: (value: number) => Promise<boolean> | void;
}

/** Campo de número que só vale ao sair dele ou com Enter. Vazio ou ilegível volta ao valor de antes. */
export function NumberField({ id, label, value, min, max, step = 1, disabled, onCommit }: Props) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const next = readNumber(text, { min, max }) ?? value;
    setText(String(next));
    if (next !== value) void Promise.resolve(onCommit(next)).then((ok) => { if (ok === false) setText(String(value)); });
  };
  return (
    <input
      id={id} type="number" inputMode="numeric" min={min} max={max} step={step} value={text} disabled={disabled} aria-label={label}
      onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
    />
  );
}
