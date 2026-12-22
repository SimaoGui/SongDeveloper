export interface Limits { min: number; max: number }

/** Número inteiro dentro dos limites, ou null se o texto não diz nenhum. Number("") é 0, e viraria o mínimo. */
export function readNumber(text: string, { min, max }: Limits): number | null {
  const value = text.trim() === "" ? Number.NaN : Number(text.replace(",", "."));
  return Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : null;
}
