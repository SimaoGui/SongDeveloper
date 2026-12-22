import type { TimbreId } from "@songdev/core";

export interface Source { file: string; from: number; to: number; /** O som se mantém enquanto a nota dura. */ held?: boolean }

/**
 * As gravações usadas, com a região em que cada instrumento é tocado de verdade (notas MIDI).
 * O piano brilhante, o de bar e as cordas em trêmulo saem do piano de cauda e da orquestra:
 * no FluidR3 eles são quase o mesmo som, e a diferença feita no motor é maior e não pesa nada.
 */
export const SOURCES: Partial<Record<TimbreId, Source>> = {
  grand_piano: { file: "acoustic_grand_piano", from: 33, to: 93 },
  electric_grand: { file: "electric_grand_piano", from: 33, to: 93 },
  ep_70s: { file: "electric_piano_1", from: 36, to: 90 },
  ep_80s: { file: "electric_piano_2", from: 36, to: 90 },
  clavinet: { file: "clavinet", from: 36, to: 84 },
  harpsichord: { file: "harpsichord", from: 36, to: 87 },
  celesta: { file: "celesta", from: 48, to: 96 },
  jazz_organ: { file: "drawbar_organ", from: 36, to: 90, held: true },
  rock_organ: { file: "rock_organ", from: 36, to: 90, held: true },
  church_organ: { file: "church_organ", from: 36, to: 90, held: true },
  accordion: { file: "accordion", from: 42, to: 87, held: true },
  nylon_guitar: { file: "acoustic_guitar_nylon", from: 40, to: 85 },
  steel_guitar: { file: "acoustic_guitar_steel", from: 40, to: 85 },
  clean_guitar: { file: "electric_guitar_clean", from: 40, to: 85 },
  muted_guitar: { file: "electric_guitar_muted", from: 40, to: 82 },
  distortion_guitar: { file: "distortion_guitar", from: 40, to: 85, held: true },
  harp: { file: "orchestral_harp", from: 36, to: 93 },
  kalimba: { file: "kalimba", from: 48, to: 93 },
  choir: { file: "choir_aahs", from: 43, to: 85, held: true },
  orchestra: { file: "string_ensemble_1", from: 36, to: 93, held: true },
  violin: { file: "violin", from: 55, to: 91, held: true },
  cello: { file: "cello", from: 36, to: 78, held: true },
  pizzicato: { file: "pizzicato_strings", from: 36, to: 93 },
  finger_bass: { file: "electric_bass_finger", from: 28, to: 61 },
  pick_bass: { file: "electric_bass_pick", from: 28, to: 61 },
  slap_bass: { file: "slap_bass_1", from: 28, to: 61 },
  fretless_bass: { file: "fretless_bass", from: 28, to: 61 },
  upright_bass: { file: "acoustic_bass", from: 28, to: 61 },
};
export const STEP = 3;

const NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
export const fileOf = (file: string, midi: number): string => `FluidR3_GM/${file}-mp3/${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}.mp3`;
