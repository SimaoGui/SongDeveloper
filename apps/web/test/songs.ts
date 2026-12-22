import { emptySong, type Hit, type InstrumentId, type Note, type Part, type Song } from "@songdev/core";

let count = 0;
export const part = (instrument: InstrumentId, patch: Partial<Part> = {}): Part => ({
  id: `parte-${++count}`, name: instrument, instrument, source: "escrita", volumeDb: -6, muted: false, solo: false,
  darkness: 0, reverb: 0, echo: 0, notes: [], hits: [], ...patch,
});
export const note = (pitch: string, startBeat: number, beats = 0.5, velocity = 0.8): Note => ({ pitch, startBeat, beats, velocity });
export const hit = (drum: Hit["drum"], startBeat: number, velocity = 0.9): Hit => ({ drum, startBeat, velocity });

/** Três partes com tempos quebrados, para testar sincronia. */
export function threeParts(): Song {
  return {
    ...emptySong(), bpm: 113, parts: [
      part("electric_piano", { id: "teclado", notes: [note("A3", 0), note("C4", 0.5), note("E4", 1.25), note("G4", 15.75, 0.25)] }),
      part("bass_synth", { id: "baixo", notes: [note("A1", 0, 1), note("E2", 7.3333, 0.6), note("G1", 12, 2)] }),
      part("drum_kit", { id: "bateria", hits: Array.from({ length: 16 }, (_, i) => hit(i % 4 === 0 ? "kick" : "hihat_closed", i)) }),
    ],
  };
}
