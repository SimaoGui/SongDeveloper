import { useId } from "react";
import type { SingMode } from "../mic/analyse.ts";

const MODES: { value: SingMode; label: string }[] = [{ value: "melodia", label: "Melodia" }, { value: "batida", label: "Batida" }];

export function ModeSwitch({ value, onChange, disabled }: { value: SingMode; onChange: (mode: SingMode) => void; disabled?: boolean | undefined }) {
  const name = useId();
  return (
    <fieldset className="opcoes" disabled={disabled}>
      <legend className="oculto">O que você vai cantar</legend>
      {MODES.map((m) => (
        <label key={m.value}><input type="radio" name={name} checked={value === m.value} onChange={() => onChange(m.value)} /><span>{m.label}</span></label>
      ))}
    </fieldset>
  );
}
