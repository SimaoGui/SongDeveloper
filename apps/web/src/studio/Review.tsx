import { hzToMidi, INSTRUMENT_LABELS, noteLabel, pitchToMidi, type InstrumentId, type Note, type Song } from "@songdev/core";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fitToLoop, type Fitted, type Help } from "../mic/analyse.ts";
import { formatHz, noteName } from "../mic/pitch-text.ts";
import { useStudio } from "../state/studio.ts";
import { allSung, deletePicked, extendLoop, joinRepeats, listenTo, pickNote, playAs, remeasure, replayTake, setHelp, setPicked, setStrength, shiftPicked, silenceTake, startOnOne, takePastLoop, undoCorrections } from "../state/take.ts";
import { useVoice, type SungTake } from "../state/voice-state.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { bars, capital, count, DRUM_LABELS, shortKey } from "../ui/instruments.ts";
import { NoteBar } from "./NoteBar.tsx";
import { NotePicker, type NoteActions } from "./NotePicker.tsx";
import { StaffLines, StaffNames, VoiceTrace } from "./Staff.tsx";
import { across, APART, drumStaff, pitchStaff, rangeWith, voicePath } from "./staff.ts";

const actions: NoteActions = { pick: pickNote, shift: shiftPicked, swap: setPicked, remove: deletePicked };
const HELP: Record<Help, { name: string; tip: string }> = {
  cantei: { name: "Como cantei", tip: "Só arredonda para a nota mais próxima." },
  leve: { name: "Leve", tip: "Conserta as que passaram perto." },
  inteligente: { name: "Inteligente", tip: "Procura a melodia que você quis cantar." },
};
const FIRMNESS = [
  { name: "Solto", value: 0.35, tip: "Deixa quase como você fez." },
  { name: "Médio", value: 0.75, tip: "Puxa para o tempo sem endurecer." },
  { name: "Firme", value: 1, tip: "Coloca cada batida bem no tempo." },
];
const TONES: readonly InstrumentId[] = ["electric_piano", "piano", "organ", "pluck", "strings", "voices", "flute", "saxophone", "brass", "synth_lead", "synth_pad", "bass_electric"];

/** Depois de cantar: conferir, corrigir notas e escolher com que som tocar. */
export function Review({ take }: { take: SungTake }) {
  const { request, step, picked } = useVoice();
  const thinking = useStudio((s) => s.thinking);
  const bar = useRef<HTMLDivElement>(null);
  // No celular a barra da nota fica abaixo da dobra.
  useLayoutEffect(() => { if (picked !== null) bar.current?.scrollIntoView({ block: "nearest" }); }, [picked]);
  const { capture, fit, marks, heard } = take;
  const beat = heard.mode === "batida", other = beat ? "melodia" : "batida", busy = thinking || step !== "idle";
  const note = picked === null ? undefined : capture.notes[picked], mark = picked === null ? undefined : marks[picked];

  return (
    <section className="conferir" aria-label="O que você cantou">
      <div className="conferir-topo">
        <div><h1>Entendi assim</h1><Summary take={take} /><Spoke take={take} busy={busy} /><Laps take={take} busy={busy} /><PastLoop take={take} busy={busy} /></div>
        <Listen take={take} busy={busy} />
      </div>
      <div className="rolagem">{beat ? <BeatStaff take={take} /> : <MelodyStaff take={take} picked={picked} />}</div>
      <div className="nota-barra" ref={bar}>
        {note && mark
          ? <NoteBar pitch={note.pitch} detail={`você cantou ${noteLabel(mark.sung)}, ${formatHz(note.sungHz!)} Hz`} options={mark.options} only={capture.notes.length === 1} actions={actions} wordy />
          : (
            <>
              <p className="quieto">{beat ? "Preto é a batida no tempo. Laranja é onde você bateu." : `Laranja é a sua voz, preto é a nota que eu entendi.${marks.some((m) => m.doubtful) ? " Tracejada é a que me deixou em dúvida." : ""} Toque em uma nota para trocar.`}</p>
              {take.edits.size > 0 && <Button className="bt pequeno" off={busy} onClick={undoCorrections}>Desfazer correções</Button>}
            </>
          )}
      </div>
      <div className="ajustes-canto">
        {beat ? <><div><Timing fit={fit} busy={busy} /></div><div /></> : <><Helping fit={fit} busy={busy} /><Versions take={take} busy={busy} /></>}
        <div>
          <div className="titulo-e-mais"><h3 id="tocar-com">{request ? "Para o pedido" : "Tocar com"}</h3><Button className="mais" off={busy} onClick={() => void remeasure(other)}>Ouvir como {other}</Button></div>
          {request ? <p>{request.text ? `“${request.text}”` : "O que você falou no microfone."}</p> : (
            <div className="fichas" role="group" aria-labelledby="tocar-com">
              {(beat ? ["drum_kit" as const] : TONES).map((id) => <Button key={id} off={busy} aria-pressed={take.playAs === id} onClick={() => playAs(id)}>{capital(INSTRUMENT_LABELS[id])}</Button>)}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Summary({ take: { capture, fit, marks, heard } }: { take: SungTake }) {
  if (heard.mode === "batida") return <p role="status">{count(capture.hits.length, "batida", "batidas")}.</p>;
  const changed = marks.filter((m) => m.changed).length;
  return (
    <p role="status">
      {count(capture.notes.length, "nota", "notas")}{fit.key && ` em ${shortKey(fit.key)}`}.{" "}
      <b>{changed > 0 ? `Mudei ${changed} que ${changed === 1 ? "saiu" : "saíram"} do tom.` : fit.help === "cantei" ? "Do jeito que você cantou." : ""}</b>
    </p>
  );
}

/** Falou e cantou na mesma gravação: diz o que virou pedido, e deixa voltar atrás se era tudo canto. */
function Spoke({ take, busy }: { take: SungTake; busy: boolean }) {
  const asked = useVoice((s) => s.request !== take.waiting), { talk } = take.heard;
  if (!talk) return null;
  const where = talk.spoken.length > 1 ? "antes e depois do canto" : talk.spoken[0]![0] === 0 ? "antes do canto" : "depois do canto";
  return (
    <div className="conferir-passou">
      <p role="status">{asked ? `O que você falou ${where} vai junto como pedido.` : `Deixei de fora o que você falou ${where}.`}</p>
      <Button className="bt cheio pequeno" off={busy} onClick={() => void allSung()}>Era tudo canto</Button>
    </div>
  );
}

/** Cantou a mesma frase várias vezes: diz que as voltas viraram uma, e deixa ficar só com a primeira. */
function Laps({ take, busy }: { take: SungTake; busy: boolean }) {
  const { laps, joined } = take.heard, past = takePastLoop(take);
  // Sem juntar e com o loop aumentado, todas as voltas estão na música.
  if (laps < 2 || (!joined && !past)) return null;
  const all = laps === 2 ? "as duas" : `as ${laps}`;
  return (
    <div className="conferir-passou">
      <p role="status">{`Você cantou a frase ${laps} vezes. ${joined ? `Juntei ${all}.` : "Só a primeira entrou."}`}</p>
      <Button className="bt cheio pequeno" off={busy} onClick={() => void joinRepeats(!joined)}>{joined ? "Usar só a primeira" : `Juntar ${all}`}</Button>
      {!joined && <Extend to={past!.bars} busy={busy} />}
    </div>
  );
}

/** Cantou mais que o loop: diz o que ficou de fora e oferece um loop em que tudo cabe. */
function PastLoop({ take, busy }: { take: SungTake; busy: boolean }) {
  const past = takePastLoop(take);
  if (!past || (take.heard.laps > 1 && !take.heard.joined)) return null;
  return (
    <div className="conferir-passou">
      <p role="status">Você cantou mais que {bars(take.fit.loopBeats / 4)}, o tamanho do loop. Só a primeira volta entrou.</p>
      <Extend to={past.bars} busy={busy} />
    </div>
  );
}
function Extend({ to, busy }: { to: Song["loopBars"] | null; busy: boolean }) {
  return to && <Button className="bt cheio pequeno" off={busy} onClick={() => void extendLoop(to)}>Aumentar o loop para {bars(to)}</Button>;
}

function Listen({ take, busy }: { take: SungTake; busy: boolean }) {
  const playing = useStudio((s) => s.playing);
  return (
    <div className="conferir-ouvir">
      <Button className="bt cheio" off={busy} onClick={() => (playing ? silenceTake() : replayTake())}><Icon name={playing ? "pause" : "play"} />{playing ? "Parar" : "Ouvir"}</Button>
      <div className="seg" role="group" aria-label="O que ouvir">
        <Button off={busy} aria-pressed={take.listenTo === "notas"} onClick={() => listenTo("notas")}>Notas</Button>
        <Button off={busy} aria-pressed={take.listenTo === "voz"} onClick={() => listenTo("voz")}>Minha voz</Button>
      </div>
    </div>
  );
}

const midiOf = (note: Note): number => pitchToMidi(note.pitch)!;

function MelodyStaff({ take: { capture, fit, marks }, picked }: { take: SungTake; picked: number | null }) {
  const { notes, voice = [] } = capture, beats = fit.loopBeats;
  const { rows, row, at } = pitchStaff(rangeWith(notes.map(midiOf), voice.flatMap((piece) => piece.map(([, midi]) => midi))), fit.key);
  const look = (note: Note, i: number) => {
    const { source, changed, doubtful, sung } = marks[i]!;
    return {
      key: source,
      style: { left: across(note.startBeat, beats), width: across(note.beats * APART, beats), top: `${at(midiOf(note))}%` },
      data: { "data-mudou": changed ? "sim" : undefined, "data-duvida": doubtful ? "sim" : undefined } as const,
      label: [changed && `você cantou ${noteLabel(sung)}`, doubtful && "em dúvida"].filter(Boolean).join(", "),
      inside: <span className="bloco-nome">{noteName(note.pitch)}{doubtful && "?"}</span>,
    };
  };
  const sang = notes.map((note, i) => ({ note, mark: marks[i]! })).filter(({ mark }) => mark.changed);
  return (
    <div className="pauta">
      <StaffNames rows={rows} />
      <NotePicker
        className="grade" noteClass="bloco" style={{ "--sem": `${row}%`, "--compassos": beats / 4 }} label={count(notes.length, "nota", "notas")}
        notes={notes} picked={picked} actions={actions} look={look}
        front={sang.map(({ note, mark }) => (
          <span key={mark.source} className="cantou" aria-hidden="true" style={{ left: `calc(${across(note.startBeat, beats)} + 0.2%)`, top: `${at(Math.min(hzToMidi(note.sungHz!), midiOf(note))) + 5.2}%` }}>
            <span className="palavra">cantou </span>{noteName(mark.sung)}
          </span>
        ))}
      ><StaffLines rows={rows} /><VoiceTrace d={voicePath(voice, beats, at)} /></NotePicker>
    </div>
  );
}

function BeatStaff({ take: { capture: { hits }, struck, fit } }: { take: SungTake }) {
  const { rows, at } = drumStaff(hits.map((h) => h.drum)), beats = fit.loopBeats;
  return (
    <div className="pauta" style={{ "--nomes": "68px" }}>
      <StaffNames rows={rows} />
      <div className="grade" role="img" aria-label={hits.map((h) => DRUM_LABELS[h.drum]).join(", ")} style={{ "--sem": "7%", "--compassos": beats / 4 }}>
        <StaffLines rows={rows} />
        {hits.map((h, i) => <i key={i} className="bloco" style={{ left: across(h.startBeat, beats), width: "1.9%", top: `${at(h.drum)}%` }} />)}
        {struck.map((h, i) => <i key={i} className="real" style={{ left: `calc(${across(h.startBeat, beats)} + 0.75%)`, top: `${at(h.drum)}%` }} />)}
      </div>
    </div>
  );
}

interface FitProps { fit: SungTake["fit"]; busy: boolean }

function Helping({ fit, busy }: FitProps) {
  const [timing, setTiming] = useState(false);
  const panel = useId();
  return (
    <div>
      <div className="titulo-e-mais"><h3>Ajuda na afinação</h3><button type="button" className="mais" aria-expanded={timing} aria-controls={panel} onClick={() => setTiming(!timing)}>Ajustar o tempo</button></div>
      <div className="seg" role="group" aria-label="Ajuda na afinação">
        {Object.entries(HELP).map(([help, { name }]) => <Button key={help} off={busy} aria-pressed={fit.help === help} onClick={() => setHelp(help as Help)}>{name}</Button>)}
      </div>
      <p>{HELP[fit.help].tip}</p>
      <div id={panel} className="tempo">{timing && <Timing fit={fit} busy={busy} />}</div>
    </div>
  );
}

function Timing({ fit, busy }: FitProps) {
  const now = FIRMNESS.reduce((a, b) => (Math.abs(b.value - fit.strength) < Math.abs(a.value - fit.strength) ? b : a));
  return (
    <>
      <div className="titulo-e-mais">
        <h3>Ajuste ao tempo</h3>
        <Button className="chave curta" role="switch" off={busy} aria-checked={fit.fromFirst} title="Leva o primeiro som para o começo do loop" onClick={() => startOnOne(!fit.fromFirst)}><span>Começar no tempo 1</span><i aria-hidden="true" /></Button>
      </div>
      <div className="seg" role="group" aria-label="Ajuste ao tempo">
        {FIRMNESS.map(({ name, value }) => <Button key={name} off={busy} aria-pressed={value === now.value} onClick={() => setStrength(value)}>{name}</Button>)}
      </div>
      <p>{now.tip}</p>
    </>
  );
}

/** As outras melodias que o mesmo canto pode ser. */
function Versions({ take: { heard, fit }, busy }: { take: SungTake; busy: boolean }) {
  const versions = useMemo(() => heard.readings.map((_, version) => fitToLoop(heard, { ...fit, help: "inteligente", version })), [heard, fit]);
  if (versions.length < 2) return <div />;
  const all = versions.flatMap((v) => v.capture.notes.map(midiOf)), low = Math.min(...all), high = Math.max(...all, low + 6);
  return (
    <div>
      <h3>Outras versões</h3>
      <div className="versoes" role="group" aria-label="Outras versões">
        {versions.map((version, i) => (
          <Button key={i} off={busy} aria-pressed={fit.help === "inteligente" && fit.version === i} onClick={() => setHelp("inteligente", i)}>
            <svg viewBox="0 0 108 30" preserveAspectRatio="none" aria-hidden="true"><path d={sketch(version, fit.loopBeats, low, high)} /></svg><span>{i === 0 ? "Mais provável" : `Versão ${i + 1}`}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}
const sketch = ({ capture }: Fitted, beats: number, low: number, high: number): string =>
  capture.notes.map((note) => `M${((note.startBeat / beats) * 108).toFixed(1)} ${(27 - ((midiOf(note) - low) / (high - low)) * 24).toFixed(1)}h${((note.beats / beats) * 100).toFixed(1)}`).join("");
