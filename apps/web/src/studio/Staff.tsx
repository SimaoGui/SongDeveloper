import type { ReactNode } from "react";
import type { StaffRow } from "./staff.ts";

/** Os nomes ao lado da pauta. */
export function StaffNames({ rows, lit = null }: { rows: readonly StaffRow[]; lit?: number | null }) {
  return <ol className="pauta-nomes" aria-hidden="true">{rows.map((r) => <li key={r.id} style={{ top: `${r.at}%` }} data-acesa={r.midi !== null && r.midi === lit ? "sim" : undefined}>{r.label}</li>)}</ol>;
}
export const StaffLines = ({ rows }: { rows: readonly StaffRow[] }): ReactNode => rows.map((r) => <i key={r.id} className="linha" data-tonica={r.tonic ? "sim" : undefined} style={{ top: `${r.at}%` }} />);

export function VoiceTrace({ d }: { d: string }) {
  return <svg className="traco" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"><path d={d} vectorEffect="non-scaling-stroke" /></svg>;
}
