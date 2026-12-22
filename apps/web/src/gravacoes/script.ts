import { emptySong, LOOP_BARS, type Part, type Song } from "@songdev/core";
import type { Sample } from "@songdev/phase0";

export type Guided = Extract<Sample, { kind: "melodia" | "batida" }>;
export const isGuided = (s: Sample): s is Guided => s.kind === "melodia" || s.kind === "batida";

export const KINDS = ["calibracao", "melodia", "batida", "pedido"] as const satisfies readonly Sample["kind"][];
export const KIND_LABELS: Record<Sample["kind"], string> = { calibracao: "Sons da boca", melodia: "Melodias", batida: "Batidas", pedido: "Pedidos falados" };

/** Duração em compassos inteiros. */
export function totalBeats(sample: Guided): number {
  const end = sample.kind === "melodia" ? Math.max(...sample.notes.map((n) => n.startBeat + n.beats)) : Math.max(...sample.hits.map((h) => h.startBeat + 0.25));
  return Math.max(4, Math.ceil(end / 4) * 4);
}

/** A referência vira uma música de uma parte só, para usar o mesmo motor do estúdio. */
export function referenceSong(sample: Guided, withSound: boolean): Song {
  const bars = totalBeats(sample) / 4;
  const loopBars = LOOP_BARS.find((n) => n >= bars) ?? 8;
  const base = { id: "referencia", name: "referência", source: "escrita", volumeDb: -4, muted: false, solo: false, darkness: 0, reverb: 0.1, echo: 0 } as const;
  const part: Part = sample.kind === "melodia"
    ? { ...base, instrument: "piano", notes: sample.notes.map((n) => ({ ...n, velocity: 0.85 })), hits: [] }
    : { ...base, instrument: "drum_kit", notes: [], hits: sample.hits.map((h) => ({ ...h, velocity: 0.9 })) };
  return { ...emptySong(), bpm: sample.bpm, loopBars, parts: withSound ? [part] : [] };
}

/** Sílabas com a posição de cada uma. O roteiro usa "–" para silêncio e "|" entre compassos. */
export function syllableSteps(syllables: string, beats: number): { text: string; beat: number }[] {
  const tokens = syllables.split(/\s+/).filter((t) => t && t !== "|");
  return tokens.map((text, i) => ({ text, beat: (i * beats) / tokens.length })).filter((t) => t.text !== "–");
}

/** A próxima que falta, começando depois da atual e dando a volta. */
export function nextMissing(samples: readonly Sample[], recorded: ReadonlySet<string>, after: string | null): Sample | null {
  const start = after === null ? 0 : samples.findIndex((s) => s.id === after) + 1;
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[(start + i) % samples.length]!;
    if (!recorded.has(sample.id)) return sample;
  }
  return null;
}
