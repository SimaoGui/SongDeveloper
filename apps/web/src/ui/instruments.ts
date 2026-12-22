import { TONICS, type DrumId, type InstrumentId, type Key, type Song } from "@songdev/core";
import type { IconName } from "./icons.tsx";

export type Family = "teclas" | "dedilhado" | "sintetizador" | "cordas" | "baixo" | "bateria";
export const FAMILY: Record<InstrumentId, Family> = {
  piano: "teclas", electric_piano: "teclas", organ: "teclas", pluck: "dedilhado", synth_lead: "sintetizador", synth_pad: "sintetizador",
  strings: "cordas", bass_synth: "baixo", bass_electric: "baixo", drum_kit: "bateria",
};
/** Cada família tem cor e desenho próprios: a cor nunca é a única pista. */
export const FAMILY_ICON: Record<Family, IconName> = {
  teclas: "keys", dedilhado: "pluck", sintetizador: "synth", cordas: "strings", baixo: "bass", bateria: "drums",
};
export const DRUM_LABELS: Record<DrumId, string> = {
  kick: "bumbo", snare: "caixa", hihat_closed: "chimbal", hihat_open: "aberto", clap: "palma", tom: "tom",
};
/** De cima para baixo, como numa partitura de bateria. */
export const DRUM_ORDER: readonly DrumId[] = ["hihat_open", "hihat_closed", "clap", "snare", "tom", "kick"];

export const ALL_KEYS: readonly Key[] = (["minor", "major"] as const).flatMap((mode) => TONICS.map((tonic) => ({ tonic, mode })));
/** Enquanto ninguém escolheu o tom nem há notas, o tom gravado na música é só um valor inicial. */
export const hasKey = (song: Song): boolean => song.keySet === true || song.parts.some((p) => p.notes.length > 0);
export const seconds = (ms: number): string => `${(ms / 1000).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
