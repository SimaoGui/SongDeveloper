import type { DrumId, Hit, Note } from "@songdev/core";
import type { AlignOptions, DetectedHit, DetectedNote, DrumProfile, PitchFrame, Recording } from "./types.ts";
export type * from "./types.ts";

// Assinaturas fixas do pacote. O navegador e as provas da Fase 0 dependem delas.
const todo = (): never => { throw new Error("não implementado"); };

/** Curva de altura da gravação inteira. */
export function trackPitch(_rec: Recording): PitchFrame[] { return todo(); }
/** Altura de um único quadro, para mostrar os Hz ao vivo. frame tem LIVE_FRAME_SIZE amostras. */
export const LIVE_FRAME_SIZE = 2048;
export function livePitch(_frame: Float32Array, _sampleRate: number): Omit<PitchFrame, "timeSec"> { return todo(); }
export function detectNotes(_rec: Recording): DetectedNote[] { return todo(); }
export function detectHits(_rec: Recording, _profile?: DrumProfile): DetectedHit[] { return todo(); }
/** Cada gravação de exemplo contém o mesmo som repetido algumas vezes. */
export function trainDrumProfile(_examples: { drum: DrumId; recording: Recording }[]): DrumProfile { return todo(); }
export function notesToLoop(_notes: DetectedNote[], _options: AlignOptions): Note[] { return todo(); }
export function hitsToLoop(_hits: DetectedHit[], _options: AlignOptions): Hit[] { return todo(); }
/** WAV PCM de 16 bits. decodeWav aceita 16 e 24 bits e float 32, mono ou estéreo (mistura para mono). */
export function encodeWav(_rec: Recording): Uint8Array { return todo(); }
export function decodeWav(_bytes: Uint8Array): Recording { return todo(); }
