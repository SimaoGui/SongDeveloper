import type { ApplyResult } from "./apply.ts";
import type { ToolArgs } from "./commands.ts";
import {
  BEATS_PER_BAR, MAX_SECTIONS, MAX_SONG_BARS, loopBeats,
  type InstrumentId, type Part, type Section, type Song,
} from "./song.ts";

const fail = (error: string): ApplyResult => ({ ok: false, error });
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** "a, b e c". */
export const listOf = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} e ${names.at(-1)}`);

// ---------- Ler ----------

export const songBars = (song: Song): number => song.sections?.reduce((sum, s) => sum + s.bars, 0) ?? song.loopBars;
export const songSeconds = (song: Song): number => (songBars(song) * BEATS_PER_BAR * 60) / song.bpm;
/** "1:52". */
export const clock = (seconds: number): string => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}`;

/** Um pedaço da música tocado de uma vez: uma volta do loop, ou o começo dela quando a seção acaba antes. */
export interface Turn {
  /** Onde ele começa na música, em batidas. */
  start: number;
  beats: number;
  section: string | null;
  /** Quantas voltas desta seção vieram antes. */
  nth: number;
  silent: readonly string[];
}
export function songTurns(song: Song): Turn[] {
  const loop = loopBeats(song), turns: Turn[] = [];
  if (!song.sections) return [{ start: 0, beats: loop, section: null, nth: 0, silent: [] }];
  let start = 0;
  for (const { id, bars, silent } of song.sections) {
    for (let done = 0, nth = 0; done < bars * BEATS_PER_BAR; done += loop, nth++) {
      const beats = Math.min(loop, bars * BEATS_PER_BAR - done);
      turns.push({ start, beats, section: id, nth, silent });
      start += beats;
    }
  }
  return turns;
}

const FEMININE = /^(?:intro|estrofe|ponte|parte|quebra|\w*a|\w*cao)$/;
/** "uma Ponte", "um Refrão". */
export const isFeminine = (name: string): boolean => FEMININE.test(plain(name).split(/[\s-]/)[0]!);
/** O nome da seção. Quando há mais de uma com ele, diz qual delas é: "2º Refrão". */
export function sectionLabel(sections: readonly Section[], section: Section): string {
  const same = sections.filter((s) => s.name === section.name);
  return same.length === 1 ? section.name : `${same.indexOf(section) + 1}${isFeminine(section.name) ? "ª" : "º"} ${section.name}`;
}
/** "no Refrão", "na Introdução e no 2º Verso". Com todos os refrões, é "no Refrão" mesmo. */
export function inSections(sections: readonly Section[], ids: readonly string[]): string {
  const phrases = new Set(sections.filter((s) => ids.includes(s.id)).map((section) => {
    const all = sections.every((s) => s.name !== section.name || ids.includes(s.id));
    return `${isFeminine(section.name) ? "na" : "no"} ${all ? section.name : sectionLabel(sections, section)}`;
  }));
  return listOf([...phrases]);
}

// ---------- Mudar ----------

/** "Refrão" vira "refrao", e o seguinte, "refrao-2". O Helium prevê esses nomes quando cria a seção e a usa no mesmo pedido. */
function sectionId(name: string, taken: readonly { id: string }[]): string {
  const base = plain(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "secao";
  let id = base;
  for (let n = 2; taken.some((s) => s.id === id); n++) id = `${base}-${n}`;
  return id;
}

/** Quem não toca, a partir de quem toca. Texto: por que não dá. */
function silentBut(song: Song, name: string, playing: readonly string[] | undefined): string[] | string {
  if (!playing) return [];
  const unknown = playing.find((id) => !song.parts.some((p) => p.id === id));
  if (unknown !== undefined) return `não achei a parte "${unknown}"`;
  if (playing.length === 0) return `faltou dizer quem toca em ${name}; sem a lista, todas as partes tocam`;
  return song.parts.map((p) => p.id).filter((id) => !playing.includes(id));
}

const bars = (n: number) => `${n} ${n === 1 ? "compasso" : "compassos"}`;
const withSections = (song: Song, sections: Section[] | undefined): Song => {
  const { sections: _before, ...rest } = song;
  return sections?.length ? { ...rest, sections } : rest;
};
function finish(song: Song, sections: Section[], message: (next: Song) => string): ApplyResult {
  if (sections.length > MAX_SECTIONS) return fail(`o limite é de ${MAX_SECTIONS} seções`);
  const next = withSections(song, sections);
  if (songBars(next) > MAX_SONG_BARS) return fail(`a música pode ter até ${MAX_SONG_BARS} compassos, e assim teria ${songBars(next)}`);
  return { ok: true, song: next, message: message(next) };
}
const LOOP_AGAIN = "Tirei as seções: a música voltou a ser um loop só.";

export function setSections(song: Song, args: ToolArgs<"set_sections">): ApplyResult {
  if (args.sections.length === 0) return song.sections ? { ok: true, song: withSections(song, undefined), message: LOOP_AGAIN } : fail("a música já é um loop só");
  const sections: Section[] = [];
  for (const { name, bars: length, parts } of args.sections) {
    const silent = silentBut(song, name, parts);
    if (typeof silent === "string") return fail(silent);
    sections.push({ id: sectionId(name, sections), name, bars: length, silent });
  }
  return finish(song, sections, (next) => `Dividi a música em ${sections.length === 1 ? "uma seção" : `${sections.length} seções`}: ${listOf(sections.map((s) => s.name))}. Ela tem ${clock(songSeconds(next))}.${sections.some((s) => s.silent.length > 0) ? " As partes entram aos poucos." : ""}`);
}

export function editSection(song: Song, args: ToolArgs<"edit_section">): ApplyResult {
  const { operation, section_id: id, name, position } = args;
  const sections = song.sections ?? [];
  const insert = (section: Section, at: number, others = sections) => others.toSpliced(Math.min(others.length, Math.max(0, at)), 0, section);

  if (operation === "add") {
    if (!name) return fail("faltou o nome da seção");
    const silent = silentBut(song, name, args.parts);
    if (typeof silent === "string") return fail(silent);
    const added: Section = { id: sectionId(name, sections), name, bars: args.bars ?? sections.at(-1)?.bars ?? song.loopBars, silent };
    return finish(song, insert(added, position ? position - 1 : sections.length), () => `Acrescentei a seção ${name}, de ${bars(added.bars)}.`);
  }

  const at = sections.findIndex((s) => s.id === id), section = sections[at];
  if (!section) return fail(id === undefined ? "faltou dizer qual seção" : `não achei a seção "${id}"`);
  const label = sectionLabel(sections, section);
  const others = sections.filter((s) => s !== section);
  switch (operation) {
    case "remove":
      return others.length === 0 ? { ok: true, song: withSections(song, undefined), message: LOOP_AGAIN } : finish(song, others, () => `Tirei a seção ${label}.`);
    case "duplicate":
      return finish(song, insert({ ...section, id: sectionId(section.name, sections) }, position ? position - 1 : at + 1), () => `Dupliquei a seção ${label}.`);
    case "move": {
      if (!position) return fail("faltou dizer para onde levar a seção");
      const moved = insert(section, position - 1, others);
      return finish(song, moved, () => `${label} agora é a ${moved.indexOf(section) + 1}ª seção.`);
    }
    case "update": {
      const silent = silentBut(song, label, args.parts);
      if (typeof silent === "string") return fail(silent);
      const changes: string[] = [];
      if (name !== undefined) changes.push(`se chama ${name}`);
      if (args.bars !== undefined) changes.push(`tem ${bars(args.bars)}`);
      if (args.parts) changes.push(`toca com ${listOf(song.parts.filter((p) => !silent.includes(p.id)).map((p) => p.name))}`);
      if (changes.length === 0) return fail("nenhuma mudança informada");
      // O id não muda com o nome: quem está repetindo a seção continua nela.
      const next = { ...section, name: name ?? section.name, bars: args.bars ?? section.bars, silent: args.parts ? silent : section.silent };
      return finish(song, sections.map((s) => (s === section ? next : s)), () => `${label} agora ${listOf(changes)}.`);
    }
  }
}

/** Texto: a primeira seção que não existe. */
function unknownSection(song: Song, ids: readonly string[]): string | null {
  if (!song.sections) return "a música ainda não tem seções";
  const unknown = ids.find((id) => !song.sections!.some((s) => s.id === id));
  return unknown === undefined ? null : `não achei a seção "${unknown}"`;
}

/** Quem já não toca em lugar nenhum das seções escolhidas entra; `only` também cala a parte no resto da música. */
function placed(sections: readonly Section[], partId: string, plays: "only" | "also" | "not", ids: readonly string[]): Section[] {
  return sections.map((section) => {
    const chosen = ids.includes(section.id), was = !section.silent.includes(partId);
    const now = plays === "only" ? chosen : chosen ? plays === "also" : was;
    if (now === was) return section;
    return { ...section, silent: now ? section.silent.filter((id) => id !== partId) : [...section.silent, partId] };
  });
}

export function placePart(song: Song, part: Part, { plays, sections: ids }: ToolArgs<"place_part">): ApplyResult {
  const problem = unknownSection(song, ids);
  if (problem) return fail(problem);
  const where = inSections(song.sections!, ids), name = part.name.charAt(0).toUpperCase() + part.name.slice(1);
  const message = plays === "not" ? `${name} não toca mais ${where}.` : `${name} agora toca ${plays === "only" ? "só" : "também"} ${where}.`;
  return { ok: true, song: { ...song, sections: placed(song.sections!, part.id, plays, ids) }, message };
}

/** Uma parte que acabou de entrar em `song`, para tocar só nestas seções. */
export function placeNew(song: Song, partId: string, ids: readonly string[] | undefined): { song: Song; message: string } | string {
  if (!ids) return { song, message: "" };
  const problem = unknownSection(song, ids);
  if (problem) return problem;
  const everywhere = song.sections!.every((s) => ids.includes(s.id));
  return { song: { ...song, sections: placed(song.sections!, partId, "only", ids) }, message: everywhere ? "" : ` Toca só ${inSections(song.sections!, ids)}.` };
}

/** Uma parte apagada sai também das listas de quem não toca: outra pode ganhar o mesmo id. */
export const forgetPart = (song: Song, partId: string): Song =>
  song.sections?.some((s) => s.silent.includes(partId)) ? { ...song, sections: song.sections.map((s) => ({ ...s, silent: s.silent.filter((id) => id !== partId) })) } : song;

// ---------- Sugerir ----------

/** Quem costuma guardar a entrada para o refrão. */
const LIFTS: readonly InstrumentId[] = ["voices", "strings", "brass", "synth_pad"];
const SUPPORTS: readonly InstrumentId[] = ["electric_piano", "piano", "pluck", "organ", "synth_pad", "strings", "voices"];

/** Quem toca em cada trecho quando a pessoa só diz os nomes: a música cresce até o refrão. Vazio quer dizer todas. */
function usualPlayers(name: string, parts: readonly Part[]): string[] | undefined {
  const word = plain(name);
  const all = parts.map((p) => p.id);
  if (parts.length < 2) return undefined;
  if (/^(?:intro|final|fim|saida|encerramento|abertura)/.test(word)) {
    // Uma base sozinha, ou o que houver de mais parecido com ela.
    const base = SUPPORTS.flatMap((instrument) => parts.filter((p) => p.instrument === instrument))[0] ?? parts.find((p) => p.instrument !== "drum_kit") ?? parts[0]!;
    return [base.id];
  }
  if (/^(?:verso|estrofe)/.test(word)) {
    const calm = parts.filter((p) => !LIFTS.includes(p.instrument)).map((p) => p.id);
    // Sem um coral ou umas cordas para guardar, o refrão ganha a última parte que entrou.
    return calm.length > 0 && calm.length < all.length ? calm : all.length > 2 ? all.slice(0, -1) : undefined;
  }
  if (/^ponte/.test(word)) {
    const soft = parts.filter((p) => p.instrument !== "drum_kit").map((p) => p.id);
    return soft.length > 0 && soft.length < all.length ? soft : undefined;
  }
  return undefined;
}
/** Seções prontas para `set_sections`, a partir dos nomes. `length` vale mais que o tamanho de costume. */
export function suggestSections(song: Song, names: readonly { name: string; bars?: number | undefined }[]): ToolArgs<"set_sections">["sections"] {
  const short = Math.max(4, song.loopBars), long = Math.max(8, song.loopBars);
  return names.map(({ name, bars: length }) => {
    const parts = usualPlayers(name, song.parts);
    return { name, bars: length ?? (/^(?:intro|final|fim|saida|encerramento|abertura|pre)/.test(plain(name)) ? short : long), ...(parts && { parts }) };
  });
}
/** O que o botão da tela cria. */
export const USUAL_SECTIONS = ["Introdução", "Verso", "Refrão", "Verso", "Refrão", "Final"].map((name) => ({ name }));
