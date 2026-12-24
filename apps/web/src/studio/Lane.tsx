import { hzToMidi, isAudible, loopBeats, midiToPitch, noteLabel, pitchToMidi, TIMBRES, timbreOf, type Note, type Part } from "@songdev/core";
import { useMemo } from "react";
import { moved, pickLaneNote, removeLaneNote, shiftLaneNote, swapLaneNote, useNoteEdit } from "../state/note-edit.ts";
import { closePanel, toggleSound, useHiddenVoices, usePanel } from "../state/panel.ts";
import { command, useStudio } from "../state/studio.ts";
import { Icon } from "../ui/icons.tsx";
import { capital, count, DRUM_ORDER } from "../ui/instruments.ts";
import { NotePicker, type NoteActions } from "./NotePicker.tsx";
import { VoiceTrace } from "./Staff.tsx";
import { across, pitchStaff, rangeOf, voicePath } from "./staff.ts";

/** O que as notas de uma faixa aceitam. A barra de correção usa o mesmo. */
export const laneActions = (partId: string): NoteActions => ({
  pick: (index) => { if (index !== null) closePanel(); pickLaneNote(index === null ? null : partId, index); },
  shift: shiftLaneNote,
  swap: swapLaneNote,
  remove: () => void removeLaneNote(),
});

export function Lane({ part }: { part: Part }) {
  const song = useStudio((s) => s.song);
  const waiting = useStudio((s) => s.waiting.has(part.id));
  const selected = useStudio((s) => s.selected === part.id);
  const here = useStudio((s) => s.song.sections?.find((section) => section.id === s.section));
  const out = here?.silent.includes(part.id) ?? false;
  const open = usePanel((s) => s.panel === "som") && selected;
  const drums = part.instrument === "drum_kit";
  const timbre = capital(TIMBRES[timbreOf(part)].label);
  const mix = (change: Record<string, unknown>) => void command("mix_part", { part_id: part.id, ...change });

  return (
    <li className="faixa" data-escolhida={open ? "sim" : undefined} data-muda={isAudible(part, song) && !out ? undefined : "sim"} data-espera={waiting && !out ? "sim" : undefined}>
      <div className="faixa-ficha">
        <div className="faixa-titulo">
          <button type="button" className="faixa-nome" aria-expanded={open} title="Abrir o som desta parte" onClick={() => toggleSound(part.id)}><Icon name={part.instrument} /><span>{capital(part.name)}</span></button>
          <button type="button" className="faixa-timbre" aria-label={`Timbre de ${part.name}: ${timbre}. Trocar`} onClick={() => toggleSound(part.id)}><span>{out ? "Não toca aqui" : waiting ? "Entra na próxima volta" : timbre}</span><Icon name="next" /></button>
        </div>
        <button type="button" className="bt so-ic pequeno solo" aria-pressed={part.solo} aria-label={`Ouvir só ${part.name}`} title={part.solo ? "Voltar a ouvir todas" : "Ouvir só esta parte"} onClick={() => mix({ solo: !part.solo })}><Icon name="solo" /></button>
        <button type="button" className="bt so-ic pequeno" aria-pressed={part.muted} aria-label={`Silenciar ${part.name}`} title={part.muted ? "Voltar a ouvir" : "Silenciar"} onClick={() => mix({ muted: !part.muted })}><Icon name={part.muted ? "muted" : "sound"} /></button>
      </div>
      <div className="grade">{drums ? <LaneHits part={part} beats={loopBeats(song)} /> : part.notes.length > 0 && <LaneNotes part={part} beats={loopBeats(song)} />}</div>
    </li>
  );
}

/** Uma batida acende por este tanto de tempo. */
const HIT_BEATS = 0.22;
function LaneHits({ part: { hits, name }, beats }: { part: Part; beats: number }) {
  return (
    <div className="miolo" role="img" aria-label={`${name}: ${count(hits.length, "batida", "batidas")}`}>
      {hits.map((hit, i) => <i key={i} className="batida" data-de={hit.startBeat} data-ate={hit.startBeat + HIT_BEATS} style={{ left: across(hit.startBeat, beats), top: `${7 + DRUM_ORDER.indexOf(hit.drum) * 17.2}%` }} />)}
    </div>
  );
}

function LaneNotes({ part, beats }: { part: Part; beats: number }) {
  const hidden = useHiddenVoices((s) => s.hidden.has(part.id));
  const draft = useNoteEdit((s) => (s.draft?.partId === part.id ? s.draft : null));
  const actions = useMemo(() => laneActions(part.id), [part.id]);
  const notes = draft ? part.notes.map((note, i) => (i === draft.index ? moved(note, draft.semitones) : note)) : part.notes;
  const voice = hidden ? undefined : part.voice;
  const { row, at } = pitchStaff(rangeOf([...notes.map((n) => pitchToMidi(n.pitch)!), ...(voice ?? []).flatMap((piece) => piece.map(([, midi]) => midi))], 1, 11), null);
  const look = (note: Note) => {
    const sung = note.sungHz ? midiToPitch(Math.round(hzToMidi(note.sungHz))) : note.pitch;
    return {
      style: { left: across(note.startBeat, beats), width: across(note.beats, beats), top: `${at(pitchToMidi(note.pitch)!)}%` },
      data: { "data-de": note.startBeat, "data-ate": note.startBeat + note.beats } as const,
      ...(sung === note.pitch ? {} : { label: `você cantou ${noteLabel(sung)}` }),
    };
  };
  return (
    <NotePicker
      className="miolo" noteClass="nota" style={{ "--sem": `${row}%` }} label={`${count(notes.length, "nota", "notas")} de ${part.name}`}
      notes={notes} picked={draft?.index ?? null} actions={actions} look={look}
    >{voice && <VoiceTrace d={voicePath(voice, beats, at)} />}</NotePicker>
  );
}
