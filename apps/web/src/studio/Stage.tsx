import { loopBeats, midiToHz, noteLabel, pitchToMidi, type Note } from "@songdev/core";
import { useEffect, useRef } from "react";
import { formatHz, noteParts, readPitch, TUNING_TEXT } from "../mic/pitch-text.ts";
import { voiceTrace } from "../mic/trace.ts";
import { currentEngine } from "../state/audio.ts";
import { useSettings } from "../state/settings.ts";
import { useStudio } from "../state/studio.ts";
import { useVoice, type SungTake } from "../state/voice-state.ts";
import { prepareCanvas, reducedMotion, useCanvasSize, useFrame } from "../ui/hooks.ts";
import { NotePicker } from "./NotePicker.tsx";
import { drawStage, stageRange, type Palette, type Range } from "./stage-canvas.ts";
import { takeActions } from "./TakeReview.tsx";

const REVEAL_MS = 900;
const INVITE_MS = 2600;

function readPalette(element: Element): Palette {
  const css = getComputedStyle(element);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    line: v("--linha"), tonic: v("--linha-forte"), text: v("--texto"), quiet: v("--texto-calmo"), voice: v("--voz"), voiceDim: v("--voz-apagada"), ink: v("--tinta"),
    families: {
      teclas: v("--teclas"), dedilhado: v("--dedilhado"), sintetizador: v("--sintetizador"), cordas: v("--cordas"), baixo: v("--baixo"), bateria: v("--bateria"),
    },
  };
}

/** O palco: a voz ao vivo desenhada em cima do loop, com nota e Hz grandes ao lado. */
export function Stage() {
  const step = useVoice((s) => s.step);
  const take = useVoice((s) => s.take);
  const picked = useVoice((s) => s.picked);
  const mode = useSettings((s) => s.singMode);
  const hasParts = useStudio((s) => s.song.parts.length > 0);
  /** Um pedido espera o canto, e nada mais disputa a tela: o palco já abre inteiro. */
  const awaiting = useVoice((s) => s.request !== null && !s.take) && !hasParts;
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(canvas);
  const palette = useRef<Palette | null>(null);
  const range = useRef<Range | null>(null);
  const takenAt = useRef(0);
  const note = useRef<HTMLElement>(null);
  const sharp = useRef<HTMLElement>(null);
  const octave = useRef<HTMLElement>(null);
  const hz = useRef<HTMLElement>(null);
  const tuning = useRef<HTMLElement>(null);
  const needle = useRef<HTMLElement>(null);
  const lit = useRef<number | null>(null);

  const recording = take?.recording;
  useEffect(() => { takenAt.current = performance.now(); }, [recording]);
  const singing = step === "singing" || step === "counting";

  const inviting = !take && (step === "idle" || step.startsWith("opening"));
  const talking = step === "talking";
  /** Sem ninguém cantando, o palco encolhe e dá lugar às faixas. */
  const busy = singing || step === "analysing";

  useFrame(() => {
    const engine = currentEngine();
    const position = engine?.position() ?? null;
    writeReading(position?.beat ?? null);
    const element = canvas.current;
    const context = element?.getContext("2d");
    const { width, height } = size.current;
    if (!element || !context || width === 0) return;
    palette.current ??= readPalette(element);
    const { song } = useStudio.getState();
    const capture = take?.capture ?? null;
    const target = stageRange(song, voiceTrace.points, capture);
    const current = range.current ?? target;
    const ease = (from: number, to: number) => (Math.abs(to - from) < 0.02 || reducedMotion() ? to : from + (to - from) * 0.14);
    range.current = { low: ease(current.low, target.low), high: ease(current.high, target.high) };
    prepareCanvas(element, context, size.current);
    drawStage(context, {
      width, height, gutter: gutterOf(element), song, beats: loopBeats(song), now: position && position.beat >= 0 ? position.beat : null, pass: position?.pass ?? 0,
      mode: take?.heard.mode ?? mode, range: range.current, trace: voiceTrace.points, capture, singing, inviting: inviting && song.parts.length === 0,
      revealed: reducedMotion() ? 1 : Math.min(1, (performance.now() - takenAt.current) / (take ? REVEAL_MS : INVITE_MS)), liveMidi: singing ? lit.current : null,
    }, palette.current);
  });

  /** Escreve direto no elemento: 60 vezes por segundo é demais para o React. */
  function writeReading(beat: number | null): void {
    const put = (element: HTMLElement | null, text: string) => { if (element && element.textContent !== text) element.textContent = text; };
    const putNote = (name: string, sign = "", height = "") => { put(note.current, name); put(sharp.current, sign); put(octave.current, height); };
    lit.current = null;
    if (step === "counting") {
      putNote(beat !== null && beat < 0 ? String(Math.min(4, Math.ceil(-beat))) : "");
      put(hz.current, mode === "batida" ? "tum, pá, ts" : "com “da” ou “ta”");
      put(tuning.current, "");
      return;
    }
    if (step === "singing" && mode === "batida") {
      putNote(voiceTrace.level > 0.25 ? "●" : "○");
      put(hz.current, "ouvindo a batida");
      put(tuning.current, "");
      return;
    }
    if (step === "singing" && voiceTrace.hz !== null) {
      const reading = readPitch(voiceTrace.hz);
      lit.current = reading.midi;
      putNote(...noteParts(reading.pitch));
      put(hz.current, `${formatHz(reading.hz)} Hz`);
      put(tuning.current, TUNING_TEXT[reading.tuning]);
      needle.current?.style.setProperty("--desvio", String(reading.cents / 50));
      needle.current?.setAttribute("data-afinado", String(reading.tuning === "afinado"));
      return;
    }
    const shown = take?.capture.notes.at(picked ?? -1);
    if (shown) {
      putNote(...noteParts(shown.pitch));
      const sungHz = shown.sungHz ?? midiToHz(pitchToMidi(shown.pitch)!);
      const nearest = readPitch(sungHz).pitch;
      put(hz.current, `${formatHz(sungHz)} Hz`);
      // O Hz é sempre o cantado. Se a nota foi corrigida ou ajustada ao tom, os dois não batem, e é preciso dizer.
      put(tuning.current, `${picked === null ? "última nota" : `nota ${picked + 1} de ${take!.capture.notes.length}`}${nearest === shown.pitch ? "" : `, cantada como ${noteLabel(nearest)}`}`);
      return;
    }
    putNote(step === "singing" ? "–" : "");
    put(hz.current, step === "singing" ? "ouvindo…" : "");
    put(tuning.current, "");
  }

  const count = take ? take.capture.notes.length + take.capture.hits.length : 0;
  const summary = singing ? "Sua voz ao vivo sobre o loop." : take ? `${count} ${take.heard.mode === "batida" ? "batidas" : "notas"} captadas do seu canto.` : "Visão geral do loop. Quando você canta, a voz aparece aqui.";
  return (
    <section className="palco" aria-label="Voz" data-passo={step} data-cantado={take ? "sim" : undefined} data-esperando={awaiting ? "sim" : undefined} data-pequeno={hasParts && !take && !busy ? "sim" : undefined}>
      <div className="leitura" aria-hidden="true">
        {(inviting || talking) && <span className="leitura-convite">{talking ? "Pode falar" : awaiting ? "Agora cante" : "Cante e veja a nota aqui"}</span>}
        <strong className="leitura-nota"><span ref={note} /><i><span ref={sharp} /><span ref={octave} /></i></strong>
        <span ref={hz} className="leitura-hz" />
        <span ref={needle} className="afinador" hidden={step !== "singing" || mode === "batida"}><i /></span>
        <span ref={tuning} className="leitura-afinacao" />
      </div>
      <div className="palco-tela">
        <canvas ref={canvas} role="img" aria-label={summary} />
        {take && take.capture.notes.length > 0 && step === "idle" && <TakeNotes take={take} picked={picked} />}
      </div>
    </section>
  );
}

/** Uma área clicável em cima de cada nota que o canvas desenhou. */
function TakeNotes({ take, picked }: { take: SungTake; picked: number | null }) {
  const song = useStudio((s) => s.song);
  const { notes } = take.capture;
  const { low, high } = stageRange(song, voiceTrace.points, take.capture);
  const beats = take.fit.loopBeats;
  const place = (n: Note) => ({ left: `${(n.startBeat / beats) * 100}%`, width: `${(n.beats / beats) * 100}%`, top: `${((high - pitchToMidi(n.pitch)! + 0.5) / (high - low + 1)) * 100}%` });
  return <NotePicker className="palco-notas" label={`${notes.length} ${notes.length === 1 ? "nota" : "notas"} do seu canto`} notes={notes} picked={picked} actions={takeActions} place={place} />;
}

const gutterOf = (element: Element): number => Number.parseFloat(getComputedStyle(element).getPropertyValue("--calha")) || 56;
