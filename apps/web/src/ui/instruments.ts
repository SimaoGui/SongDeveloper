import { keyLabel, TONICS, type DrumId, type Key, type Song } from "@songdev/core";

export const DRUM_LABELS: Record<DrumId, string> = {
  kick: "Bumbo", snare: "Caixa", hihat_closed: "Chimbal", hihat_open: "Aberto", clap: "Palma", tom: "Tom",
};
/** De cima para baixo, como numa partitura de bateria. */
export const DRUM_ORDER: readonly DrumId[] = ["hihat_open", "hihat_closed", "clap", "snare", "tom", "kick"];

export const ALL_KEYS: readonly Key[] = (["minor", "major"] as const).flatMap((mode) => TONICS.map((tonic) => ({ tonic, mode })));
/** "Dó♯ menor": o nome por extenso não cabe nos botões. */
export const shortKey = (key: Key): string => keyLabel(key).replace(" sustenido", "♯");
/** Enquanto ninguém escolheu o tom nem há notas, o tom gravado na música é só um valor inicial. */
export const hasKey = (song: Song): boolean => song.keySet === true || song.parts.some((p) => p.notes.length > 0);

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
export const bars = (n: number): string => `${n} ${n === 1 ? "compasso" : "compassos"}`;
export const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
