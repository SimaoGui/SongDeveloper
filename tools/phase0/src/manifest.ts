import type { DrumId, ToolName } from "@songdev/core";

/** Roteiro da Fase 0. A página de gravação mostra; o avaliador compara. Este arquivo roda no navegador. */
export type Sample =
  | { id: string; kind: "melodia"; title: string; bpm: number; notes: { pitch: string; startBeat: number; beats: number }[] }
  | { id: string; kind: "batida"; title: string; syllables: string; bpm: number; hits: { drum: DrumId; startBeat: number }[] }
  | { id: string; kind: "calibracao"; title: string; drum: DrumId; syllable: string; repetitions: number }
  | {
      id: string; kind: "pedido"; phrase: string;
      /** Música em que o pedido é feito. */
      fixture: "vazia" | "tres_partes";
      /** O que a pessoa teria acabado de cantar. */
      capture?: "melodia" | "batida";
      /** Qualquer uma das alternativas vale. args é comparado parcialmente. */
      accept: { tool: ToolName; args?: Record<string, unknown> }[];
    };

export const SAMPLES: Sample[] = [
  { id: "melodia-01", kind: "melodia", title: "Subida simples", bpm: 90, notes: [{ pitch: "A3", startBeat: 0, beats: 1 }, { pitch: "C4", startBeat: 1, beats: 1 }, { pitch: "E4", startBeat: 2, beats: 2 }] },
  { id: "pedido-01", kind: "pedido", phrase: "Coloca o andamento em cento e vinte", fixture: "vazia", accept: [{ tool: "set_song", args: { bpm: 120 } }] },
];
