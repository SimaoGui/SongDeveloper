import { TIMBRES, type Part, type TimbreId } from "@songdev/core";
import { useTimbre } from "../state/timbre.ts";

export function TimbreSelect({ part }: { part: Part }) {
  const { timbre, options, choose } = useTimbre(part);
  return (
    <label className="campo timbre">
      <span className="oculto">Timbre de {part.name}</span>
      <select value={timbre} onChange={(e) => void choose(e.target.value as TimbreId)}>
        {options.map((option) => <option key={option} value={option}>{TIMBRES[option].label}</option>)}
      </select>
    </label>
  );
}
