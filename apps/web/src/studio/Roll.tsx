import { midiToPitch, noteLabel, pitchToMidi, type Hit, type Note } from "@songdev/core";
import { memo, type CSSProperties } from "react";
import { DRUM_LABELS, DRUM_ORDER } from "../ui/instruments.ts";
import { NotePicker, type NoteActions } from "./NotePicker.tsx";

const across = (beat: number, beats: number) => `${(beat / beats) * 100}%`;

interface NoteRollProps { label: string; notes: readonly Note[]; beats: number; landed?: number | undefined; picked: number | null; actions: NoteActions }

/** Notas de uma faixa. Pode receber milhares de atualizações de posição sem redesenhar. */
export const NoteRoll = memo(function NoteRoll({ label, notes, beats, landed, picked, actions }: NoteRollProps) {
  const midis = notes.map((n) => pitchToMidi(n.pitch)!);
  const low = Math.min(...midis), high = Math.max(...midis);
  // Pelo menos uma oitava de altura, para uma linha de duas notas não parecer um salto enorme.
  const pad = Math.max(1, (13 - (high - low)) / 2);
  const top = high + pad, span = high - low + pad * 2;
  const place = (n: Note, i: number): CSSProperties => ({
    left: across(n.startBeat, beats), width: across(n.beats, beats), top: `${((top - midis[i]!) / span) * 100}%`,
    "--forca": 0.55 + 0.45 * n.velocity, "--quando": n.startBeat / beats,
  });
  return (
    <>
      <span className="calha" aria-hidden="true"><i>{noteLabel(midiToPitch(high))}</i>{high !== low && <i>{noteLabel(midiToPitch(low))}</i>}</span>
      <div className="rolo" key={landed} data-pousou={landed ? "sim" : undefined}>
        <NotePicker className="rolo-notas" label={label} notes={notes} picked={picked} actions={actions} place={place} />
        <b className="agora" />
      </div>
    </>
  );
});

export const DrumGrid = memo(function DrumGrid({ hits, beats, landed }: { hits: readonly Hit[]; beats: number; landed?: number | undefined }) {
  const rows = DRUM_ORDER.filter((drum) => hits.some((h) => h.drum === drum));
  return (
    <>
      <span className="calha por-linha" aria-hidden="true">{rows.map((drum) => <i key={drum}>{DRUM_LABELS[drum]}</i>)}</span>
      <div className="rolo" key={landed} data-pousou={landed ? "sim" : undefined}>
        {hits.map((h, i) => (
          <i
            key={i} className="toque" title={DRUM_LABELS[h.drum]}
            style={{ left: across(h.startBeat, beats), top: `${((rows.indexOf(h.drum) + 0.5) / rows.length) * 100}%`, "--forca": 0.45 + 0.55 * h.velocity, "--quando": h.startBeat / beats }}
          />
        ))}
        <b className="agora" />
      </div>
    </>
  );
});
