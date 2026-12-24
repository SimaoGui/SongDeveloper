import { describe, expect, it } from "vitest";
import {
  applyCommand, clock, emptySong, inSections, isSongCommand, MAX_SECTIONS, OpenRequestSchema, parseCommand, sectionLabel, SongSchema, songBars, songSeconds, songTurns, suggestSections, USUAL_SECTIONS, type Song,
} from "../src/index.ts";

let n = 0;
function run(song: Song, tool: string, args: unknown) {
  const parsed = parseCommand(tool, args);
  if (!parsed.ok) throw new Error(parsed.error);
  if (!isSongCommand(parsed.command)) throw new Error("não muda a música");
  return applyCommand(song, parsed.command, { newId: () => `p${++n}` });
}
function must(song: Song, ...calls: [tool: string, args: unknown][]): Song {
  return calls.reduce((now, [tool, args]) => {
    const r = run(now, tool, args);
    if (!r.ok) throw new Error(r.error);
    return r.song;
  }, song);
}
const says = (song: Song, tool: string, args: unknown) => { const r = run(song, tool, args); return r.ok ? r.message : `erro: ${r.error}`; };
const add = (name: string, instrument: string, more: object = {}): [string, unknown] =>
  ["add_part", { name, instrument, events_from: "written", ...(instrument === "drum_kit" ? { hits: [{ drum: "kick", startBeat: 0 }] } : { notes: [{ pitch: "A3", startBeat: 0, beats: 1 }] }), ...more }];
const band = must(emptySong(), add("teclado", "electric_piano"), add("baixo", "bass_electric"), add("bateria", "drum_kit"));
const [keys, bass, drums] = band.parts.map((p) => p.id) as [string, string, string];
const divided = must(band, ["set_sections", { sections: [{ name: "Introdução", bars: 4, parts: [keys] }, { name: "Verso", bars: 8 }, { name: "Refrão", bars: 6 }, { name: "Verso", bars: 8 }, { name: "Refrão", bars: 8 }] }]);
const ids = (song: Song) => song.sections?.map((s) => s.id);
const out = (song: Song, id: string) => song.sections!.find((s) => s.id === id)!.silent;

describe("seções", () => {
  it("dão nome a cada trecho, dizem quem toca e quanto a música dura", () => {
    expect(ids(divided)).toEqual(["introducao", "verso", "refrao", "verso-2", "refrao-2"]);
    expect(out(divided, "introducao")).toEqual([bass, drums]);
    expect(out(divided, "verso")).toEqual([]);
    expect(songBars(divided)).toBe(34);
    expect(clock(songSeconds(divided))).toBe("1:14");
    expect(clock(59.7)).toBe("1:00");
    expect(SongSchema.parse(JSON.parse(JSON.stringify(divided)))).toEqual(divided);
  });
  it("uma música antiga, sem seções, continua um loop só", () => {
    expect(SongSchema.parse(JSON.parse(JSON.stringify(band)))).toEqual(band);
    expect(songTurns(band)).toEqual([{ start: 0, beats: 16, section: null, nth: 0, silent: [] }]);
    expect(says(band, "place_part", { part_id: keys, plays: "only", sections: ["refrao"] })).toBe("erro: a música ainda não tem seções");
    expect(says(band, "set_sections", { sections: [] })).toContain("erro");
  });
  it("repetem o loop até acabar, e a última volta pode parar no meio", () => {
    expect(songTurns(divided).map((t) => [t.section, t.nth, t.start, t.beats])).toEqual([
      ["introducao", 0, 0, 16], ["verso", 0, 16, 16], ["verso", 1, 32, 16], ["refrao", 0, 48, 16], ["refrao", 1, 64, 8],
      ["verso-2", 0, 72, 16], ["verso-2", 1, 88, 16], ["refrao-2", 0, 104, 16], ["refrao-2", 1, 120, 16],
    ]);
  });

  it("uma parte entra só no refrão, também em outros lugares ou sai", () => {
    const only = must(divided, ["place_part", { part_id: drums, plays: "only", sections: ["refrao", "refrao-2"] }]);
    expect(only.sections!.map((s) => s.silent.includes(drums))).toEqual([true, true, false, true, false]);
    const also = must(only, ["place_part", { part_id: drums, plays: "also", sections: ["verso-2"] }]);
    expect(also.sections!.map((s) => s.silent.includes(drums))).toEqual([true, true, false, false, false]);
    const not = must(also, ["place_part", { part_id: drums, plays: "not", sections: ["refrao-2"] }]);
    expect(not.sections!.map((s) => s.silent.includes(drums))).toEqual([true, true, false, false, true]);
    expect(divided.sections![1]!.silent, "a música de antes não muda").toEqual([]);
    expect(says(divided, "place_part", { part_id: drums, plays: "only", sections: ["refrao", "refrao-2"] })).toBe("Bateria agora toca só no Refrão.");
    expect(says(divided, "place_part", { part_id: drums, plays: "not", sections: ["introducao", "refrao-2"] })).toBe("Bateria não toca mais na Introdução e no 2º Refrão.");
    expect(says(divided, "place_part", { part_id: drums, plays: "not", sections: ["ponte"] })).toBe('erro: não achei a seção "ponte"');
  });
  it("uma parte nova toca em tudo, a não ser que venha com as seções dela", () => {
    const everywhere = must(divided, add("coral", "voices"));
    expect(everywhere.sections).toEqual(divided.sections);
    const chorus = must(divided, add("coral", "voices", { sections: ["refrao", "refrao-2"] }));
    const id = chorus.parts.at(-1)!.id;
    expect(chorus.sections!.map((s) => s.silent.includes(id))).toEqual([true, true, false, true, false]);
    expect(says(divided, ...add("coral", "voices", { sections: ["refrao", "refrao-2"] }))).toBe("Adicionei coral com 1 nota. Toca só no Refrão.");
    expect(run(band, ...add("coral", "voices", { sections: ["refrao"] }))).toMatchObject({ ok: false });
    // Quem sai da música sai também das listas: outra parte pode ganhar o mesmo id.
    expect(must(chorus, ["remove_part", { part_id: id }]).sections).toEqual(divided.sections);
  });

  it("dá para acrescentar, mudar, copiar, levar e tirar uma seção", () => {
    const bridge = must(divided, ["edit_section", { operation: "add", name: "Ponte", parts: [keys], position: 5 }]);
    expect(ids(bridge)).toEqual(["introducao", "verso", "refrao", "verso-2", "ponte", "refrao-2"]);
    expect(bridge.sections![4]).toMatchObject({ bars: 8, silent: [bass, drums] });
    expect(ids(must(divided, ["edit_section", { operation: "duplicate", section_id: "refrao" }]))).toEqual(["introducao", "verso", "refrao", "refrao-3", "verso-2", "refrao-2"]);
    expect(ids(must(divided, ["edit_section", { operation: "move", section_id: "introducao", position: 16 }]))!.at(-1)).toBe("introducao");
    expect(ids(must(divided, ["edit_section", { operation: "remove", section_id: "verso" }]))).toEqual(["introducao", "refrao", "verso-2", "refrao-2"]);
    const renamed = must(divided, ["edit_section", { operation: "update", section_id: "verso", name: "Estrofe", bars: 12 }]);
    expect(renamed.sections![1]).toEqual({ id: "verso", name: "Estrofe", bars: 12, silent: [] });
    expect(says(divided, "edit_section", { operation: "update", section_id: "refrao", parts: [keys, bass] })).toBe("1º Refrão agora toca com teclado e baixo.");
    for (const args of [{ operation: "add" }, { operation: "update", section_id: "verso" }, { operation: "move", section_id: "verso" }, { operation: "remove" }, { operation: "remove", section_id: "nada" }, { operation: "update", section_id: "verso", parts: [] }, { operation: "add", name: "Ponte", parts: ["nada"] }]) {
      expect(run(divided, "edit_section", args), JSON.stringify(args)).toMatchObject({ ok: false });
    }
  });
  it("sem a última seção, a música volta a ser um loop", () => {
    const one = must(band, ["edit_section", { operation: "add", name: "Verso" }]);
    expect(one.sections).toEqual([{ id: "verso", name: "Verso", bars: 4, silent: [] }]);
    const none = must(one, ["edit_section", { operation: "remove", section_id: "verso" }]);
    expect(none).toEqual(band);
    expect("sections" in none).toBe(false);
    expect(must(divided, ["set_sections", { sections: [] }])).toEqual(band);
  });
  it("sem a última parte, não sobra divisão para a próxima música", () => {
    const duo = must(divided, ["remove_part", { part_id: drums }], ["remove_part", { part_id: bass }]);
    expect(ids(duo)).toEqual(ids(divided));
    expect("sections" in must(duo, ["remove_part", { part_id: keys }])).toBe(false);
  });
  it("têm limite de quantidade e de tamanho", () => {
    const many = must(band, ["set_sections", { sections: Array.from({ length: MAX_SECTIONS }, () => ({ name: "Verso", bars: 4 })) }]);
    expect(run(many, "edit_section", { operation: "add", name: "Final" })).toMatchObject({ ok: false, error: expect.stringContaining("16 seções") });
    expect(run(band, "set_sections", { sections: Array.from({ length: 3 }, () => ({ name: "Verso", bars: 64 })) })).toMatchObject({ ok: false, error: expect.stringContaining("176 compassos, e assim teria 192") });
  });

  it("dizem o nome com o artigo certo e contam as repetidas", () => {
    const { sections } = divided;
    expect(inSections(sections!, ["introducao"])).toBe("na Introdução");
    expect(inSections(sections!, ["refrao"])).toBe("no 1º Refrão");
    expect(inSections(sections!, ["introducao", "verso", "verso-2"])).toBe("na Introdução e no Verso");
    expect(sectionLabel(sections!, sections![4]!)).toBe("2º Refrão");
  });
  it("sugerem uma música que cresce até o refrão", () => {
    const choir = must(band, add("coral", "voices"));
    const song = must(choir, ["set_sections", { sections: suggestSections(choir, USUAL_SECTIONS) }]);
    const playing = song.sections!.map((s) => [s.id, s.bars, choir.parts.filter((p) => !s.silent.includes(p.id)).map((p) => p.name).join(" ")]);
    expect(playing).toEqual([
      ["introducao", 4, "teclado"], ["verso", 8, "teclado baixo bateria"], ["refrao", 8, "teclado baixo bateria coral"],
      ["verso-2", 8, "teclado baixo bateria"], ["refrao-2", 8, "teclado baixo bateria coral"], ["final", 4, "teclado"],
    ]);
    expect(suggestSections({ ...emptySong(), loopBars: 8 }, [{ name: "Introdução" }, { name: "Verso", bars: 16 }])).toEqual([{ name: "Introdução", bars: 8 }, { name: "Verso", bars: 16 }]);
  });
  it("um arquivo com seções repetidas não abre", () => {
    const [first] = divided.sections!;
    expect(OpenRequestSchema.safeParse({ song: divided }).success).toBe(true);
    expect(OpenRequestSchema.safeParse({ song: { ...divided, sections: [first, first] } }).success).toBe(false);
  });
});
