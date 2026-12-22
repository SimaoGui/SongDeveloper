import { isAudible, isInKey, midiToPitch, noteLabel, pitchToMidi, type Capture, type Hit, type Note, type Song } from "@songdev/core";
import type { SingMode } from "../mic/analyse.ts";
import { formatHz } from "../mic/pitch-text.ts";
import type { TracePoint } from "../mic/trace.ts";
import { DRUM_LABELS, DRUM_ORDER, FAMILY, type Family } from "../ui/instruments.ts";

export interface Palette { line: string; tonic: string; text: string; quiet: string; voice: string; voiceDim: string; ink: string; families: Record<Family, string> }
export interface Range { low: number; high: number }

export interface Scene {
  width: number;
  height: number;
  gutter: number;
  song: Song;
  beats: number;
  /** Batida que soa agora; null com a música parada. */
  now: number | null;
  pass: number;
  mode: SingMode;
  range: Range;
  trace: readonly TracePoint[];
  capture: Capture | null;
  /** 0 a 1: quanto do canto já virou nota na tela. */
  revealed: number;
  singing: boolean;
  inviting: boolean;
  liveMidi: number | null;
}

const MONO = '"DM Mono", ui-monospace, monospace';

/** Faixa de alturas que cabe na tela: a da música e a da voz, com folga. */
export function stageRange(song: Song, trace: readonly TracePoint[], capture: Capture | null): Range {
  let low = 55, high = 69;
  const include = (midi: number) => { low = Math.min(low, midi); high = Math.max(high, midi); };
  for (const p of song.parts) for (const n of p.notes) { const m = pitchToMidi(n.pitch)!; if (m >= 45 && m <= 84) include(m); }
  for (const p of trace) if (p.midi !== null && p.midi > 33 && p.midi < 96) include(p.midi);
  for (const n of capture?.notes ?? []) include(pitchToMidi(n.pitch)!);
  return { low: Math.floor(low) - 2, high: Math.ceil(high) + 2 };
}

export function drawStage(c: CanvasRenderingContext2D, s: Scene, p: Palette): void {
  c.clearRect(0, 0, s.width, s.height);
  const x = (beat: number) => s.gutter + (beat / s.beats) * (s.width - s.gutter);
  const row = s.height / (s.range.high - s.range.low + 1);
  const y = (midi: number) => (s.range.high - midi + 0.5) * row;
  const drums = s.mode === "batida" && (s.singing || (s.capture?.hits.length ?? 0) > 0);

  beatLines(c, s, p, x);
  if (drums) drumRows(c, s, p);
  else { pitchRows(c, s, p, y, row); songGhost(c, s, p, x, y, row); }

  if (drums) levelTrace(c, s, p, x);
  else if (s.inviting) invitation(c, s, p, x, y);
  else pitchTrace(c, s, p, x, y);
  if (s.capture) {
    if (drums) capturedHits(c, s, p, x);
    else capturedNotes(c, s, p, x, y, row);
  }
  if (s.now !== null) {
    c.fillStyle = p.text;
    c.fillRect(Math.round(x(s.now)) - 1, 0, 2, s.height);
  }
}

function beatLines(c: CanvasRenderingContext2D, s: Scene, p: Palette, x: (b: number) => number): void {
  for (let beat = 0; beat <= s.beats; beat++) {
    c.globalAlpha = beat % 4 === 0 ? 1 : 0.4;
    c.fillStyle = p.line;
    c.fillRect(Math.round(x(beat)), 0, 1, s.height);
  }
  c.globalAlpha = 1;
}

/** Só as notas do tom ganham linha, como uma pauta feita sob medida. */
function pitchRows(c: CanvasRenderingContext2D, s: Scene, p: Palette, y: (m: number) => number, row: number): void {
  c.font = `12px ${MONO}`;
  c.textBaseline = "middle";
  c.textAlign = "right";
  const near = s.liveMidi === null ? null : Math.round(s.liveMidi);
  let lastLabel = Infinity;
  for (let midi = s.range.high; midi >= s.range.low; midi--) {
    const lit = midi === near;
    if (!lit && !isInKey(midi, s.song.key)) continue;
    const tonic = midiToPitch(midi).replace(/-?\d+$/, "") === s.song.key.tonic;
    const at = y(midi);
    if (lit) {
      c.globalAlpha = 0.16;
      c.fillStyle = p.voice;
      c.fillRect(s.gutter, at - Math.max(row, 10) / 2, s.width - s.gutter, Math.max(row, 10));
      c.globalAlpha = 1;
    }
    c.fillStyle = tonic ? p.tonic : p.line;
    c.fillRect(s.gutter, Math.round(at), s.width - s.gutter, 1);
    // Sem espaço para todas, ficam com nome a tônica e a nota acesa.
    if (lit || tonic || (row >= 8 && Math.abs(at - lastLabel) >= 15)) {
      c.fillStyle = lit ? p.voice : p.quiet;
      c.fillText(noteLabel(midiToPitch(midi)), s.gutter - 10, at);
      lastLabel = at;
    }
  }
}

const drumY = (index: number, height: number) => ((index + 0.5) * height) / DRUM_ORDER.length;
function drumRows(c: CanvasRenderingContext2D, s: Scene, p: Palette): void {
  c.font = `12px ${MONO}`;
  c.textBaseline = "middle";
  c.textAlign = "right";
  DRUM_ORDER.forEach((drum, i) => {
    c.fillStyle = p.line;
    c.fillRect(s.gutter, Math.round(drumY(i, s.height)), s.width - s.gutter, 1);
    c.fillStyle = p.quiet;
    c.fillText(DRUM_LABELS[drum].slice(0, 7), s.gutter - 6, drumY(i, s.height));
  });
}

/** O resto da música, bem de leve, para a pessoa cantar em relação a ele. */
function songGhost(c: CanvasRenderingContext2D, s: Scene, p: Palette, x: (b: number) => number, y: (m: number) => number, row: number): void {
  const thick = Math.min(12, Math.max(4, row * 0.72));
  c.globalAlpha = s.singing || s.capture ? 0.3 : 0.8;
  for (const part of s.song.parts) {
    if (part.notes.length === 0 || !isAudible(part, s.song)) continue;
    c.fillStyle = p.families[FAMILY[part.instrument]];
    for (const n of part.notes) {
      const midi = pitchToMidi(n.pitch)!;
      if (midi < s.range.low || midi > s.range.high) continue;
      block(c, x(n.startBeat), y(midi) - thick / 2, x(n.startBeat + n.beats) - x(n.startBeat) - 2, thick);
    }
  }
  c.globalAlpha = 1;
}

function block(c: CanvasRenderingContext2D, left: number, top: number, width: number, height: number): void {
  c.beginPath();
  c.roundRect(left, top, Math.max(3, width), height, 3);
  c.fill();
}

/** Voltas anteriores ficam apagadas; a atual é a mais forte. */
const passAlpha = (s: Scene, pass: number) => (s.capture ? 0.32 : pass === s.pass || !s.singing ? 1 : s.pass - pass === 1 ? 0.22 : 0);

/** Acima disto, em semitons por medida, é outra nota e não um deslize da voz. */
const GLIDE = 1.5;

/** A linha engrossa com a força da voz, como um traço de pincel. Cores opacas: traços translúcidos marcariam cada emenda. */
function strokeVoice(c: CanvasRenderingContext2D, points: readonly TracePoint[], x: (b: number) => number, y: (m: number) => number, thin: number, thick: number, color: (pass: number) => string | null): void {
  c.lineJoin = c.lineCap = "round";
  let previous: TracePoint | null = null;
  for (const point of points) {
    if (previous && previous.midi !== null && point.midi !== null && previous.pass === point.pass && Math.abs(previous.midi - point.midi) < GLIDE) {
      const stroke = color(point.pass);
      if (stroke) {
        c.strokeStyle = stroke;
        c.lineWidth = thin + (thick - thin) * point.level;
        c.beginPath();
        c.moveTo(x(previous.beat), y(previous.midi));
        c.lineTo(x(point.beat), y(point.midi));
        c.stroke();
      }
    }
    previous = point;
  }
}

function pitchTrace(c: CanvasRenderingContext2D, s: Scene, p: Palette, x: (b: number) => number, y: (m: number) => number): void {
  strokeVoice(c, s.trace, x, y, 3, 13, (pass) => {
    if (s.capture) return p.voiceDim;
    return pass === s.pass || !s.singing ? p.voice : s.pass - pass === 1 ? p.voiceDim : null;
  });
  const last = s.trace.at(-1);
  if (s.singing && last && last.midi !== null) {
    c.fillStyle = p.voice;
    c.beginPath();
    c.arc(x(last.beat), y(last.midi), 7 + last.level * 7, 0, 7);
    c.fill();
  }
}

/** Primeira visita: uma melodia de exemplo se desenha sozinha e fica esperando, para mostrar o que vai acontecer. */
export const INVITATION: readonly TracePoint[] = ([[57, 0.2, 1.7], [60, 1.8, 2.7], [64, 2.8, 4.6], [62, 5, 5.7], [60, 5.8, 6.6], [59, 6.7, 7.2], [57, 7.3, 9.4], [64, 10, 10.9], [67, 11, 12.6], [65, 12.7, 13.4], [64, 13.5, 15.6]] as const)
  .flatMap(([midi, from, to], note) => Array.from({ length: Math.round((to - from) * 16) }, (_, i) => {
    const t = i / ((to - from) * 16);
    return { beat: from + (to - from) * t, pass: note, midi: midi - 0.7 * Math.exp(-i / 2.4) + 0.16 * Math.sin(i * 0.62) * Math.min(1, t * 2), level: 0.72 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.9)) };
  }));

function invitation(c: CanvasRenderingContext2D, s: Scene, p: Palette, x: (b: number) => number, y: (m: number) => number): void {
  const shown = INVITATION.slice(0, Math.ceil(INVITATION.length * s.revealed));
  strokeVoice(c, shown.map((point) => ({ ...point, beat: (point.beat * s.beats) / 16 })), x, y, 2, 10, () => p.voiceDim);
}

function levelTrace(c: CanvasRenderingContext2D, s: Scene, p: Palette, x: (b: number) => number): void {
  c.fillStyle = p.voice;
  for (const point of s.trace) {
    const alpha = passAlpha(s, point.pass);
    if (alpha === 0) continue;
    c.globalAlpha = alpha * (s.capture ? 0.6 : 0.9);
    const size = Math.max(2, point.level * s.height * 0.8);
    c.fillRect(x(point.beat) - 1.5, (s.height - size) / 2, 3, size);
  }
  c.globalAlpha = 1;
}

function capturedNotes(c: CanvasRenderingContext2D, s: Scene, p: Palette, x: (b: number) => number, y: (m: number) => number, row: number): void {
  const notes = s.capture!.notes;
  const thick = Math.min(24, Math.max(16, row * 1.05));
  const blocks = new Path2D();
  c.font = `500 13px ${MONO}`;
  c.textBaseline = "alphabetic";
  c.textAlign = "left";
  c.fillStyle = p.voice;
  notes.forEach((n: Note, i) => {
    const grown = appear(s.revealed, i, notes.length);
    if (grown === 0) return;
    const left = x(n.startBeat), full = x(n.startBeat + n.beats) - left - 3, top = y(pitchToMidi(n.pitch)!) - thick / 2;
    blocks.roundRect(left, top, Math.max(3, full * grown), thick, 3);
    const label = noteLabel(n.pitch);
    const detail = n.sungHz ? `${label} ${formatHz(n.sungHz)}` : label;
    c.globalAlpha = grown;
    c.fillText(c.measureText(detail).width < full ? detail : label, left + 1, top - 10);
  });
  c.globalAlpha = 1;
  c.fill(blocks);
  // A voz fica gravada dentro da nota: dá para ver quanto ela balançou antes do ajuste.
  c.save();
  c.clip(blocks);
  strokeVoice(c, s.trace, x, y, 1.5, 4.5, () => p.ink);
  c.restore();
}

function capturedHits(c: CanvasRenderingContext2D, s: Scene, p: Palette, x: (b: number) => number): void {
  const hits = s.capture!.hits;
  c.fillStyle = p.voice;
  hits.forEach((h: Hit, i) => {
    const size = 18 * appear(s.revealed, i, hits.length) * (0.6 + 0.4 * h.velocity);
    if (size > 0) block(c, x(h.startBeat), drumY(DRUM_ORDER.indexOf(h.drum), s.height) - size / 2, size, size);
  });
}

/** As notas surgem da esquerda para a direita, por cima do rastro da voz. */
export function appear(revealed: number, index: number, total: number): number {
  const start = (index / Math.max(1, total)) * 0.7;
  const t = Math.min(1, Math.max(0, (revealed - start) / 0.3));
  return 1 - (1 - t) ** 3;
}
