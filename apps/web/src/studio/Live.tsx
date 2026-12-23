import { hasKey, type DrumId } from "@songdev/core";
import { useEffect, useRef, useState } from "react";
import { liveBeat, liveNotes, liveVoice } from "../mic/live.ts";
import { formatHz, noteParts, readPitch } from "../mic/pitch-text.ts";
import { voiceTrace } from "../mic/trace.ts";
import { useSettings } from "../state/settings.ts";
import { useStudio } from "../state/studio.ts";
import { DRUM_LABELS } from "../ui/instruments.ts";
import { StaffLines, StaffNames, VoiceTrace } from "./Staff.tsx";
import { across, drumStaff, pitchStaff, rangeOf, voicePath, wider, type Range } from "./staff.ts";

/** O desenho da voz muda umas doze vezes por segundo. A linha do tempo anda a cada quadro, por fora do React. */
const REDRAW_MS = 80;
const DRUM_SOUND: Record<DrumId, string> = { kick: "Tum", snare: "Pá", hihat_closed: "Ts", hihat_open: "Tss", clap: "Pá", tom: "Tum" };

export function Live() {
  const [, redraw] = useState(0);
  useEffect(() => { const timer = setInterval(() => redraw((n) => n + 1), REDRAW_MS); return () => clearInterval(timer); }, []);
  const mode = useSettings((s) => s.singMode);
  return (
    <section className="vivo" aria-label="Sua voz ao vivo" style={{ "--nomes": mode === "batida" ? "68px" : "52px" }}>
      <h1 className="oculto">Cantando</h1>
      {mode === "batida" ? <LiveBeat /> : <LiveMelody />}
    </section>
  );
}

function Reading({ name, small, hz, phrase }: { name: string; small?: string; hz: string; phrase: string }) {
  return (
    <div className="leitura" aria-hidden="true">
      <div className="leitura-nota">{name}<sup>{small}</sup></div>
      <div className="leitura-hz">{hz}</div>
      <div className="leitura-frase">{phrase}</div>
    </div>
  );
}

function LiveMelody() {
  const song = useStudio((s) => s.song);
  const key = hasKey(song) ? song.key : null;
  const beats = song.loopBars * 4;
  const pass = voiceTrace.points.at(-1)?.pass ?? 0, again = pass > (voiceTrace.points[0]?.pass ?? 0);
  // Cada volta do loop recomeça o desenho: a linha do tempo passaria por cima do que já foi cantado.
  const points = voiceTrace.points.filter((p) => p.pass === pass);
  const notes = liveNotes(points, key);
  const seen = useRef<Range | null>(null);
  if (notes.length > 0) { const now = rangeOf(notes.map((n) => n.midi), 2, 18); seen.current = seen.current ? wider(seen.current, now) : now; }
  const { rows, row, at } = pitchStaff(seen.current ?? { low: 50, high: 67 }, key);
  const now = voiceTrace.hz === null ? null : readPitch(voiceTrace.hz, key);
  const [name, octave] = now ? noteParts(now.pitch) : ["–", ""];
  const lit = now && rows.find((r) => r.label === `${name}${octave}`)?.midi;

  return (
    <>
      <Reading name={name} small={octave} hz={voiceTrace.hz === null ? "" : `${formatHz(voiceTrace.hz)} Hz`} phrase={now?.phrase ?? (again ? "Pode repetir" : "Ouvindo")} />
      <div className="pauta">
        <StaffNames rows={rows} lit={lit ?? null} />
        <div className="grade" style={{ "--sem": `${row}%`, "--compassos": song.loopBars }}>
          <StaffLines rows={rows} />
          <div className="feito"><VoiceTrace d={voicePath(liveVoice(points), beats, at)} /></div>
          {notes.map((n) => <i key={n.from} className="bloco" style={{ left: across(n.from, beats), width: across(n.to - n.from, beats), top: `${at(n.midi)}%` }} />)}
          <div className="ponta" aria-hidden="true" />
        </div>
      </div>
    </>
  );
}

function LiveBeat() {
  const bars = useStudio((s) => s.song.loopBars);
  const pass = voiceTrace.points.at(-1)?.pass ?? 0;
  const hits = liveBeat.hits.filter((h) => h.pass === pass);
  const { rows, at } = drumStaff(hits.map((h) => h.drum));
  const last = liveBeat.hits.at(-1);
  return (
    <>
      <Reading name={last ? DRUM_SOUND[last.drum] : "…"} hz={last ? DRUM_LABELS[last.drum] : ""} phrase="Ouvindo a batida" />
      <div className="pauta">
        <StaffNames rows={rows} />
        <div className="grade" style={{ "--sem": "7%", "--compassos": bars }}>
          <StaffLines rows={rows} />
          <div className="feito">{hits.map((h) => <i key={h.beat} className="real" style={{ left: across(h.beat, bars * 4), top: `${at(h.drum)}%` }} />)}</div>
          <div className="ponta" aria-hidden="true" />
        </div>
      </div>
    </>
  );
}
