/** Notas, escalas e tempo. Funções puras, sem áudio. */

export const TONICS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
export type Tonic = (typeof TONICS)[number];
export type Mode = "major" | "minor";
export interface Key { tonic: Tonic; mode: Mode }

const TONIC_LABELS: Record<Tonic, string> = {
  C: "Dó", "C#": "Dó sustenido", D: "Ré", "D#": "Ré sustenido", E: "Mi", F: "Fá", "F#": "Fá sustenido",
  G: "Sol", "G#": "Sol sustenido", A: "Lá", "A#": "Lá sustenido", B: "Si",
};
/** "Ré menor", como se fala em português. */
export const keyLabel = (key: Key): string => `${TONIC_LABELS[key.tonic]} ${key.mode === "major" ? "maior" : "menor"}`;

const FLATS: Record<string, Tonic> = { Db: "C#", Eb: "D#", Gb: "F#", Ab: "G#", Bb: "A#", Cb: "B", Fb: "E", "E#": "F", "B#": "C" };
const PITCH_RE = /^([A-G])([#b]?)(-?\d)$/;

/** "A3" -> 57. Aceita sustenidos e bemóis. Devolve null se o nome for inválido. */
export function pitchToMidi(name: string): number | null {
  const m = PITCH_RE.exec(name.trim());
  if (!m) return null;
  const raw = `${m[1]}${m[2]}`;
  const tonic = FLATS[raw] ?? (raw as Tonic);
  const index = TONICS.indexOf(tonic);
  if (index < 0) return null;
  let octave = Number(m[3]);
  if (raw === "Cb") octave -= 1;
  if (raw === "B#") octave += 1;
  const midi = (octave + 1) * 12 + index;
  return midi >= 0 && midi <= 127 ? midi : null;
}

/** 57 -> "A3" (sempre com sustenidos). */
export function midiToPitch(midi: number): string {
  const n = Math.round(midi);
  return `${TONICS[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
}

export const hzToMidi = (hz: number): number => 69 + 12 * Math.log2(hz / 440);
export const midiToHz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

const STEPS: Record<Mode, readonly number[]> = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };

export function isInKey(midi: number, key: Key): boolean {
  const degree = (((Math.round(midi) - TONICS.indexOf(key.tonic)) % 12) + 12) % 12;
  return STEPS[key.mode].includes(degree);
}

/** Leva uma altura (pode ser fracionária) para a nota mais próxima do tom. */
export function snapToKey(midi: number, key: Key): number {
  const center = Math.round(midi);
  let best = center;
  let bestDistance = Infinity;
  for (let candidate = center - 2; candidate <= center + 2; candidate++) {
    if (!isInKey(candidate, key)) continue;
    const distance = Math.abs(candidate - midi);
    if (distance < bestDistance) { best = candidate; bestDistance = distance; }
  }
  return best;
}

/** Aproxima um tempo da grade. strength 0 mantém como está; 1 cola na grade. */
export function quantizeBeat(beat: number, grid: number, strength = 1): number {
  if (!(grid > 0)) return beat;
  return beat + (Math.round(beat / grid) * grid - beat) * Math.min(1, Math.max(0, strength));
}

export const secondsToBeats = (seconds: number, bpm: number): number => (seconds * bpm) / 60;
export const beatsToSeconds = (beats: number, bpm: number): number => (beats * 60) / bpm;
