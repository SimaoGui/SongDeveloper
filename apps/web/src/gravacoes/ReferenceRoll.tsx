import { noteLabel, pitchToMidi } from "@songdev/core";
import { noteName } from "../mic/pitch-text.ts";
import { across, drumStaff, pitchStaff, rangeOf } from "../studio/staff.ts";
import { StaffLines, StaffNames } from "../studio/Staff.tsx";
import { syllableSteps, totalBeats, type Guided } from "./script.ts";

/** A referência desenhada: notas com nome, ou batidas com a sílaba de cada uma. */
export function ReferenceRoll({ sample, moving }: { sample: Guided; moving: boolean }) {
  const beats = totalBeats(sample), grid = { "--compassos": beats / 4 };
  const needle = moving && <div className="gravar-agulha" aria-hidden="true" />;
  if (sample.kind === "melodia") {
    const midis = sample.notes.map((n) => pitchToMidi(n.pitch)!);
    const { rows, row, at } = pitchStaff(rangeOf(midis, 1, 13), null);
    // Aqui só importam as notas que se vai cantar.
    const used = rows.filter((r) => midis.includes(r.midi!));
    return (
      <div className="pauta">
        <StaffNames rows={used} />
        <div className="grade" role="img" aria-label={`Notas: ${sample.notes.map((n) => noteLabel(n.pitch)).join(", ")}`} style={{ ...grid, "--sem": `${row}%` }}>
          <StaffLines rows={used} />
          {sample.notes.map((n, i) => <i key={i} className="bloco" style={{ left: across(n.startBeat, beats), width: across(n.beats * 0.95, beats), top: `${at(midis[i]!)}%` }}><span className="bloco-nome">{noteName(n.pitch)}</span></i>)}
          {needle}
        </div>
      </div>
    );
  }
  const { rows, at } = drumStaff(sample.hits.map((h) => h.drum)), steps = syllableSteps(sample.syllables, beats);
  return (
    <div className="pauta" style={{ "--nomes": "68px" }}>
      <StaffNames rows={rows} />
      <div className="grade" role="img" aria-label={`Sílabas: ${sample.syllables}`} style={{ ...grid, "--sem": "7%" }}>
        <StaffLines rows={rows} />
        {sample.hits.map((h, i) => <i key={i} className="bloco" style={{ left: across(h.startBeat, beats), width: "1.9%", top: `${at(h.drum)}%` }} />)}
        {sample.hits.map((h, i) => <span key={i} className="cantou" style={{ left: across(h.startBeat, beats), top: `${at(h.drum) + 6}%` }}>{steps.find((s) => Math.abs(s.beat - h.startBeat) < 0.01)?.text}</span>)}
        {needle}
      </div>
    </div>
  );
}
