import { suggestSections, type Section, type Song } from "@songdev/core";
import { plain } from "./ids.ts";

/** Como o modo sem chave lê as seções em um pedido já sem acentos e em minúsculas. */

const WORDS: readonly { name: string; pattern: string }[] = [
  { name: "Introdução", pattern: "introduc(?:ao|oes)|intro" },
  { name: "Verso", pattern: "versos?" },
  { name: "Estrofe", pattern: "estrofes?" },
  { name: "Pré-refrão", pattern: "pre[- ]?refr(?:ao|oes)" },
  { name: "Refrão", pattern: "refr(?:ao|oes)" },
  { name: "Interlúdio", pattern: "interludios?" },
  { name: "Ponte", pattern: "pontes?" },
  { name: "Final", pattern: "final|encerramento" },
];
const HERE = "[nd]?(?:est|ess)a secao|secao atual";
const ORDINALS = ["primeir", "segund", "terceir", "quart", "quint", "sext"];
const ORDINAL = `(?:(?:${ORDINALS.join("|")}|ultim)[oa]s?|\\d+[oaºª])`;
const ANY = WORDS.map((w) => w.pattern).join("|");
/** Entre dois nomes da mesma lista: "no verso e no refrão", "introdução de 4 compassos, verso". */
const LIST = new RegExp(`\\b(${ANY})((?: (?:de|com) \\d+(?: compassos?)?)?)\\s*(?:, (?:e )?|,| e )\\s*(?=(?:(?:[nd]?[oa]s?|uma?|outr[oa]|mais uma?|depois|${ORDINAL}) )*(?:${ANY})\\b)`, "g");
/** Uma lista de seções vira um trecho só, antes de o "e" e a vírgula separarem os pedidos. */
export const joinSections = (text: string): string => text.replace(LIST, "$1$2 & ");

export interface SpokenSection { name: string; index: number; end: number; ids: string[]; /** Só existe depois de criada. */ missing: boolean }

export function sectionsIn(text: string, song: Song, here?: string): SpokenSection[] {
  const sections = song.sections ?? [];
  // Nomes que a pessoa inventou também valem.
  const own = sections.filter((s) => !WORDS.some((w) => new RegExp(`^(?:${w.pattern})$`).test(plain(s.name))))
    .map((s) => ({ name: s.name, pattern: plain(s.name).replace(/[^a-z0-9 ]/g, ".") }));
  const words = [...own, ...WORDS];
  const pattern = new RegExp(`(?:\\b(${ORDINAL}) )?(?<![\\w-])(?:${words.map((w) => `(${w.pattern})`).join("|")}|(${HERE}))(?: (\\d+)(?! ?(?:compassos?|bpm|vezes)))?(?![\\w-])`, "g");
  const found: SpokenSection[] = [];
  for (const match of text.matchAll(pattern)) {
    const at = words.findIndex((_, i) => match[i + 2] !== undefined), number = match[words.length + 3];
    const place = { index: match.index, end: match.index + match[0].length };
    if (at < 0) {
      if (sections.some((s) => s.id === here)) found.push({ name: "", ...place, ids: [here!], missing: false });
      continue;
    }
    const { name, pattern: word } = words[at]!;
    // "No final do refrão" e "uma viradinha no final" falam do fim de um trecho.
    if (name === "Final" && (/^ d[oa]s? /.test(text.slice(place.end)) || /\bvirad\w+ (?:de \w+ )?no $/.test(text.slice(0, place.index)))) continue;
    const same = sections.filter((s) => new RegExp(`^(?:${word})(?: \\d+)?$`).test(plain(s.name)));
    // "Uma virada no final" e "a nota do final" falam do fim do loop.
    if (name === "Final" && same.length === 0 && !/\bencerramento\b|&|\b(?:um|cria|coloca) final\b/.test(text)) continue;
    const ids = pick(same, match[1], number).map((s) => s.id);
    found.push({ name, ...place, ids, missing: ids.length === 0 });
  }
  return found;
}

/** Sem dizer qual, valem todas as seções com o nome. */
function pick(same: readonly Section[], ordinal: string | undefined, number: string | undefined): readonly Section[] {
  if (ordinal?.startsWith("ultim")) return same.slice(-1);
  const nth = ordinal ? parseInt(ordinal, 10) || ORDINALS.findIndex((o) => ordinal.startsWith(o)) + 1 : Number(number ?? 0);
  return nth > 0 ? same.slice(nth - 1, nth) : same;
}

const AROUND = new RegExp(`(?:\\b(?:so|somente|apenas|tambem) )?(?:\\ba partir |\\bdepois |\\bantes )?(?:\\b(?:n[oa]s?|d[oa]s?|em|para|pr[oa]s?|a|o|as|os) )?\\0`, "g");
/** O pedido sem os nomes das seções nem as palavras que os ligam, para sobrar quem toca e o que fazer. */
export function withoutSections(text: string, found: readonly SpokenSection[]): string {
  let out = "", last = 0;
  for (const { index, end } of found) { out += `${text.slice(last, index)}\0`; last = end; }
  return (out + text.slice(last)).replace(AROUND, " ").replace(/&/g, " ").replace(/\s+/g, " ").trim();
}

/** "introdução de 4 compassos, verso de 8": o tamanho vem depois de cada nome. */
export function namedSections(text: string, found: readonly SpokenSection[]): { name: string; bars?: number }[] {
  const each = /\bcada\b|\btod[oa]s\b/.test(text) ? /\b(\d+) compassos?\b/.exec(text)?.[1] : undefined;
  return found.map(({ name, end }, i) => {
    const bars = each ?? /^ (?:de|com) (\d+)\b/.exec(text.slice(end, found[i + 1]?.index))?.[1];
    return { name, ...(bars && Number(bars) > 0 && { bars: Number(bars) }) };
  });
}

/** Seções para uma música que ainda é um loop só, quando o pedido fala de uma delas. */
export function firstSections(song: Song, found: readonly SpokenSection[]): { name: string; bars: number }[] {
  const names = new Set([...found.map((s) => s.name), "Refrão", ...(found.some((s) => s.name === "Estrofe") ? [] : ["Verso"])]);
  return suggestSections({ ...song, parts: [] }, WORDS.filter((w) => names.has(w.name)).map(({ name }) => ({ name }))).map(({ name, bars }) => ({ name, bars }));
}
