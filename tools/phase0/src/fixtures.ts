import { emptySong, midiToHz, pitchToMidi, type Capture, type DrumId, type Hit, type Note, type Part, type Song, type TurnRequest } from "@songdev/core";
import { callsOf, type Sample } from "./manifest.ts";

type RequestSample = Extract<Sample, { kind: "pedido" }>;

/** Nota como sai do canto: um pouco desafinada em relação à altura escolhida. */
const sung = (pitch: string, startBeat: number, beats: number, cents: number): Note => ({
  pitch, startBeat, beats, velocity: 0.8, sungHz: Math.round(midiToHz(pitchToMidi(pitch)! + cents / 100) * 10) / 10,
});
const hit = (drum: DrumId, startBeat: number): Hit => ({ drum, startBeat, velocity: 0.9 });

const MIX = { volumeDb: -6, muted: false, solo: false, darkness: 0, reverb: 0.15, echo: 0 } as const;

/** Teclado dedilhado em Am, F, C e G, com 16 notas levemente fora da grade, como saem da voz. */
const KEYS_LINE = ["A3", "C4", "E4", "C4", "F3", "A3", "C4", "A3", "C4", "E4", "G4", "E4", "G3", "B3", "D4", "B3"];
const LATE = [0, 0.04, -0.03, 0.06];
const keyboard: Part = {
  ...MIX, id: "teclado-base", name: "teclado base", instrument: "electric_piano", source: "canto", darkness: 0.2, hits: [],
  notes: KEYS_LINE.map((pitch, i) => sung(pitch, i + LATE[i % 4]!, 0.9, (i % 5) * 6 - 12)),
};

const bass: Part = {
  ...MIX, id: "baixo", name: "baixo", instrument: "bass_electric", source: "escrita", hits: [],
  notes: ["A1", "A1", "F1", "F1", "C2", "C2", "G1", "G1"].map((pitch, i) => ({ pitch, startBeat: i * 2, beats: 1.5, velocity: 0.8 })),
};

const drums: Part = {
  ...MIX, id: "bateria", name: "bateria", instrument: "drum_kit", source: "boca", notes: [],
  hits: [0, 4, 8, 12].flatMap((bar) => [hit("kick", bar), hit("hihat_closed", bar + 0.5), hit("snare", bar + 1), hit("kick", bar + 2), hit("kick", bar + 2.5), hit("snare", bar + 3)]),
};

export const SONGS: Record<RequestSample["fixture"], Song> = {
  vazia: emptySong(),
  tres_partes: { ...emptySong(), parts: [keyboard, bass, drums] },
};

export const CAPTURES: Record<NonNullable<RequestSample["capture"]>, Capture> = {
  melodia: {
    notes: [
      sung("A3", 0, 0.5, -4), sung("C4", 0.5, 0.5, 8), sung("E4", 1, 1, 5), sung("D4", 2, 0.5, -10), sung("C4", 2.5, 0.5, 3), sung("B3", 3, 1, -7),
      sung("G3", 4, 1, 6), sung("B3", 5, 1, 2), sung("A3", 6, 2, -5),
    ],
    hits: [],
  },
  batida: {
    notes: [],
    hits: [hit("kick", 0), hit("snare", 1), hit("kick", 2), hit("kick", 2.5), hit("snare", 3), hit("kick", 4), hit("snare", 5), hit("kick", 6), hit("kick", 6.5), hit("snare", 7)],
  },
};

export const captureFor = (sample: RequestSample): Capture | undefined => sample.capture && CAPTURES[sample.capture];

/** Pedir para tocar só faz sentido com a música parada; nos outros pedidos o loop está rodando. */
export function contextFor(sample: RequestSample): TurnRequest["context"] {
  const asksToPlay = sample.accept.flatMap(callsOf).some((a) => a.tool === "transport" && a.args?.action === "play");
  return { playing: !asksToPlay, positionBeat: 0 };
}
