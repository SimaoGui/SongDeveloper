import { emptySong, type Song } from "@songdev/core";

/** Tira acentos e deixa em minúsculas, para comparar textos em português. */
export const plain = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** "Teclado Base" vira "teclado-base". */
export const slug = (name: string): string => plain(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "parte";

/**
 * O id sai do nome para o Helium poder prever qual será e já mexer na parte nova
 * no mesmo pedido ("um baixo, bem baixinho").
 */
export function partIdFor(name: string, song: Song = emptySong(), reserved: ReadonlySet<string> = new Set()): string {
  const base = slug(name);
  const taken = (id: string) => reserved.has(id) || song.parts.some((p) => p.id === id);
  let id = base;
  for (let n = 2; taken(id); n++) id = `${base}-${n}`;
  return id;
}
