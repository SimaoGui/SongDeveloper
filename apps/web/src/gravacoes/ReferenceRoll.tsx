import { midiToPitch, noteLabel, pitchToMidi } from "@songdev/core";
import { DRUM_LABELS, DRUM_ORDER } from "../ui/instruments.ts";
import { syllableSteps, totalBeats, type Guided } from "./script.ts";

/** A referência desenhada: notas com nome, ou batidas com a sílaba de cada uma. */
export function ReferenceRoll({ sample }: { sample: Guided }) {
  const beats = totalBeats(sample);
  const left = (beat: number) => `${(beat / beats) * 100}%`;
  if (sample.kind === "melodia") {
    const midis = sample.notes.map((n) => pitchToMidi(n.pitch)!);
    const high = Math.max(...midis), span = Math.max(7, high - Math.min(...midis)) + 1;
    const top = (midi: number) => `${((high - midi) / span) * 100}%`;
    return (
      <div className="ref-moldura" role="img" aria-label={`Notas: ${sample.notes.map((n) => noteLabel(n.pitch)).join(", ")}`} style={{ "--altura": `${100 / span}%` }}>
        {/* O nome de cada altura fica ao lado: dentro de uma nota curta ele sairia cortado. */}
        <div className="ref-nomes">{[...new Set(midis)].map((midi) => <i key={midi} style={{ top: top(midi) }}>{noteLabel(midiToPitch(midi))}</i>)}</div>
        <div className="referencia" style={{ "--batidas": beats }}>
          {sample.notes.map((n, i) => <i key={i} className="ref-nota" style={{ left: left(n.startBeat), width: left(n.beats), top: top(midis[i]!) }}><span>{noteLabel(n.pitch)}</span></i>)}
          <b className="agora" />
        </div>
      </div>
    );
  }
  const rows = DRUM_ORDER.filter((d) => sample.hits.some((h) => h.drum === d));
  const steps = syllableSteps(sample.syllables, beats);
  return (
    <div className="referencia batida" style={{ "--batidas": beats, "--linhas": rows.length }} role="img" aria-label={`Sílabas: ${sample.syllables}`}>
      {sample.hits.map((h, i) => (
        <i key={i} className="ref-toque" style={{ left: left(h.startBeat), top: `${((rows.indexOf(h.drum) + 0.5) / rows.length) * 100}%` }} title={DRUM_LABELS[h.drum]}>
          {steps.find((s) => Math.abs(s.beat - h.startBeat) < 0.01)?.text}
        </i>
      ))}
      <b className="agora" />
    </div>
  );
}
