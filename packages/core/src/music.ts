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

/** "F#4" -> "Fá♯4", para mostrar à pessoa. */
export function noteLabel(pitch: string): string {
  const midi = pitchToMidi(pitch);
  if (midi === null) return pitch;
  const [tonic, sharp] = TONIC_LABELS[TONICS[midi % 12]!].split(" ");
  return `${tonic}${sharp ? "♯" : ""}${Math.floor(midi / 12) - 1}`;
}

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

/** Até onde uma sensível cantada em tom menor (o Sol♯ de Lá menor) é intencional, em semitons. */
const LEADING_TONE_REACH = 0.3;
const isLeadingTone = (midi: number, key: Key): boolean => key.mode === "minor" && (midi - TONICS.indexOf(key.tonic) + 13) % 12 === 0;

/** Leva uma altura (pode ser fracionária) para a nota mais próxima do tom. */
export function snapToKey(midi: number, key: Key): number {
  const center = Math.round(midi);
  if (isLeadingTone(center, key) && Math.abs(midi - center) <= LEADING_TONE_REACH) return center;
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

// Perfis de Krumhansl e Kessler: quanto cada grau da escala soa "em casa" em cada modo.
const PROFILES: Record<Mode, readonly number[]> = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
};

/** Tom mais provável de uma melodia. Devolve null se ela tem menos de três notas diferentes. */
export function guessKey(notes: readonly { pitch: string; startBeat: number; beats: number }[]): Key | null {
  const weights = new Array<number>(12).fill(0);
  const sorted = [...notes].sort((a, b) => a.startBeat - b.startBeat);
  const classes = sorted.map((n) => pitchToMidi(n.pitch)! % 12);
  sorted.forEach((n, i) => { weights[classes[i]!]! += Math.min(n.beats, 4); });
  if (new Set(classes).size < 3) return null;
  const total = weights.reduce((a, b) => a + b, 0);
  const sung = weights.map((w) => w / total);
  // Melodias costumam começar e, mais ainda, terminar na tônica.
  weights[classes[0]!]! += total * 0.1;
  weights[classes.at(-1)!]! += total * 0.2;

  let best: { key: Key; score: number } | null = null;
  for (const mode of ["major", "minor"] as const) {
    TONICS.forEach((tonic, root) => {
      const key: Key = { tonic, mode };
      // Um tom que deixa notas cantadas de fora faria o ajuste ao tom errar essas notas.
      const outside = sung.reduce((sum, w, pc) => sum + (isInKey(pc, key) || isLeadingTone(pc + 12, key) ? 0 : w), 0);
      const score = correlation(weights, weights.map((_, pc) => PROFILES[mode][(pc - root + 12) % 12]!)) - outside;
      if (!best || score > best.score) best = { key, score };
    });
  }
  return best!.key;
}

function correlation(a: readonly number[], b: readonly number[]): number {
  const mean = (v: readonly number[]) => v.reduce((x, y) => x + y, 0) / v.length;
  const ma = mean(a), mb = mean(b);
  let ab = 0, aa = 0, bb = 0;
  a.forEach((v, i) => { const x = v - ma, y = b[i]! - mb; ab += x * y; aa += x * x; bb += y * y; });
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}
