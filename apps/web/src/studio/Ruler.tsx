import { loopBeats } from "@songdev/core";
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { holdPlayhead, movePlayhead, playheadBeat } from "../state/playhead.ts";
import { useStudio } from "../state/studio.ts";
import { useVoice } from "../state/voice-state.ts";
import { beatText, beatUnder, keepInLoop } from "./playhead.ts";

/** A que distância da barra ainda dá para pegá-la, em pixels. O dedo precisa de mais espaço que o mouse. */
const REACH = { mouse: 7, touch: 18 };
/** Menos que isto é um clique, e ele é da nota que está embaixo da barra. */
const DRAG_PX = 3;
const BAR = 4;

/** `beat` é para onde a barra foi levada; null enquanto ela não saiu do lugar. */
interface Grab { id: number; startX: number; offset: number; moving: boolean; beat: number | null }

/** Os compassos e a barra de tocar. `area` é tudo o que a barra atravessa: dá para pegá-la em qualquer altura. */
export function Ruler({ area }: { area: RefObject<HTMLElement | null> }) {
  const song = useStudio((s) => s.song), beats = loopBeats(song);
  // Durante a medida do atraso a música não pode tocar.
  const off = useVoice((s) => s.step === "measuring");
  useStudio((s) => s.playing);
  const ruler = useRef<HTMLDivElement>(null), handle = useRef<HTMLDivElement>(null);
  const [, redraw] = useState(0);

  useEffect(() => {
    const whole = area.current!;
    if (off) return;
    let grab: Grab | null = null, justDragged = false;
    const place = () => ruler.current!.getBoundingClientRect();
    /** Distância até a barra, se o ponteiro está em um lugar por onde ela passa. */
    const near = (event: PointerEvent): number | null => {
      if (!(event.target as Element).closest(".grade, .compassos")) return null;
      const { left, width } = place(), away = event.clientX - (left + (playheadBeat() / beats) * width);
      return Math.abs(away) <= REACH[event.pointerType === "touch" ? "touch" : "mouse"] ? away : null;
    };
    const mark = (name: "perto" | "arrastando", on: boolean) => { if (on) whole.dataset[name] = "sim"; else delete whole.dataset[name]; };
    const start = (now: Grab) => {
      now.moving = true;
      whole.setPointerCapture(now.id);
      mark("arrastando", true);
      // Depois de arrastar, as setas continuam o ajuste. O contorno do foco só aparece para quem usa o teclado.
      handle.current!.dataset.ponteiro = "sim";
      handle.current!.focus({ preventScroll: true });
    };
    const finish = (keep: boolean) => {
      if (!grab) return;
      const { moving, beat, id } = grab;
      grab = null;
      mark("arrastando", false);
      if (!moving) return;
      if (whole.hasPointerCapture(id)) whole.releasePointerCapture(id);
      // O navegador ainda manda um clique depois de soltar.
      justDragged = true;
      setTimeout(() => { justDragged = false; });
      if (keep && beat !== null) movePlayhead(beat); else holdPlayhead(null);
      redraw((n) => n + 1);
    };
    const move = (now: Grab, x: number) => holdPlayhead(now.beat = beatUnder(x - now.offset, place(), beats));

    const down = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) return;
      const away = near(event), onRuler = ruler.current!.contains(event.target as Node);
      if (away === null && !onRuler) return;
      grab = { id: event.pointerId, startX: event.clientX, offset: away ?? 0, moving: false, beat: null };
      // Na régua não há nota para escolher: a barra vem até o ponteiro.
      if (onRuler) { event.preventDefault(); start(grab); if (away === null) move(grab, event.clientX); }
    };
    const moved = (event: PointerEvent) => {
      if (!grab) { mark("perto", event.pointerType !== "touch" && near(event) !== null); return; }
      if (event.pointerId !== grab.id) return;
      if (grab.beat === null && Math.abs(event.clientX - grab.startX) < DRAG_PX) return;
      if (!grab.moving) start(grab);
      move(grab, event.clientX);
    };
    const up = (event: PointerEvent) => { if (event.pointerId === grab?.id) finish(true); };
    const cancel = (event: PointerEvent) => { if (event.pointerId === grab?.id) finish(false); };
    const leave = () => mark("perto", false);
    const click = (event: MouseEvent) => { if (justDragged) { event.stopPropagation(); event.preventDefault(); } };
    // Esc devolve a barra ao lugar.
    const key = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape" && grab?.moving) { event.preventDefault(); event.stopPropagation(); finish(false); } };
    whole.addEventListener("pointerdown", down);
    whole.addEventListener("pointermove", moved);
    whole.addEventListener("pointerup", up);
    whole.addEventListener("pointercancel", cancel);
    whole.addEventListener("pointerleave", leave);
    whole.addEventListener("click", click, true);
    addEventListener("keydown", key, true);
    return () => {
      finish(false);
      leave();
      whole.removeEventListener("pointerdown", down);
      whole.removeEventListener("pointermove", moved);
      whole.removeEventListener("pointerup", up);
      whole.removeEventListener("pointercancel", cancel);
      whole.removeEventListener("pointerleave", leave);
      whole.removeEventListener("click", click, true);
      removeEventListener("keydown", key, true);
    };
  }, [area, beats, off]);

  const byKeyboard = () => { delete handle.current!.dataset.ponteiro; };
  function press(event: KeyboardEvent): void {
    byKeyboard();
    if (off || event.ctrlKey || event.metaKey || event.altKey) return;
    const beat = playheadBeat();
    const to: Record<string, number | undefined> = {
      ArrowLeft: Math.ceil(beat - 1.001), ArrowDown: Math.ceil(beat - 1.001), ArrowRight: Math.floor(beat + 1.001), ArrowUp: Math.floor(beat + 1.001),
      PageDown: beat - BAR, PageUp: beat + BAR, Home: 0, End: beats - 1,
    };
    const next = to[event.key];
    if (next === undefined) return;
    event.preventDefault();
    movePlayhead(keepInLoop(next, beats));
    redraw((n) => n + 1);
  }

  const beat = playheadBeat();
  return (
    <div className="compassos" ref={ruler}>
      {Array.from({ length: song.loopBars }, (_, i) => <span key={i} aria-hidden="true">{i + 1}</span>)}
      <div
        className="agulha" ref={handle} role="slider" tabIndex={0} aria-disabled={off} title="Arraste para escolher de onde a música toca"
        aria-label="De onde a música toca" aria-valuemin={0} aria-valuemax={beats} aria-valuenow={Math.round(beat * 4) / 4} aria-valuetext={beatText(beat)}
        onKeyDown={press} onBlur={byKeyboard}
      />
    </div>
  );
}
