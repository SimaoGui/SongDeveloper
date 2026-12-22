import type { Song } from "./song.ts";

export interface SongHistory { past: Song[]; present: Song; future: Song[] }
const LIMIT = 100;

export const startHistory = (present: Song): SongHistory => ({ past: [], present, future: [] });

/** Uma fala da pessoa gera uma versão, mesmo que o Helium chame várias funções. */
export function commit(history: SongHistory, next: Song): SongHistory {
  // Pedir o que já está assim não gasta um desfazer nem apaga o refazer.
  if (next === history.present || JSON.stringify(next) === JSON.stringify(history.present)) return history;
  return { past: [...history.past, history.present].slice(-LIMIT), present: next, future: [] };
}
export function undo(h: SongHistory): SongHistory | null {
  const previous = h.past.at(-1);
  return previous ? { past: h.past.slice(0, -1), present: previous, future: [h.present, ...h.future] } : null;
}
export function redo(h: SongHistory): SongHistory | null {
  const next = h.future[0];
  return next ? { past: [...h.past, h.present], present: next, future: h.future.slice(1) } : null;
}
