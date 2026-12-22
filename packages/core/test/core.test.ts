import { describe, expect, it } from "vitest";
import {
  phraseBars,
  applyCommand, applyPattern, commit, emptySong, hzToMidi, isAudible, isSongCommand, midiToPitch, parseCommand, pitchToMidi,
  quantizeBeat, redo, snapToKey, startHistory, toolDeclarations, undo, type ApplyContext, type Capture, type Song,
} from "../src/index.ts";

let n = 0;
const ctx = (capture?: Capture): ApplyContext => ({ capture, newId: () => `p${++n}` });
function run(song: Song, tool: string, args: unknown, capture?: Capture) {
  const parsed = parseCommand(tool, args);
  if (!parsed.ok) throw new Error(parsed.error);
  if (!isSongCommand(parsed.command)) throw new Error("não muda a música");
  return applyCommand(song, parsed.command, ctx(capture));
}
function must(song: Song, tool: string, args: unknown, capture?: Capture) {
  const r = run(song, tool, args, capture);
  if (!r.ok) throw new Error(r.error);
  return r;
}
const sung: Capture = {
  notes: [
    { pitch: "A3", startBeat: 0, beats: 0.5, velocity: 0.8, sungHz: 219.4 },
    { pitch: "C4", startBeat: 0.5, beats: 0.5, velocity: 0.8, sungHz: 262.8 },
    { pitch: "E4", startBeat: 1, beats: 1, velocity: 0.8, sungHz: 331 },
  ],
  hits: [],
};

describe("notas", () => {
  it("converte Hz, MIDI e nomes", () => {
    expect(midiToPitch(hzToMidi(220))).toBe("A3");
    expect(pitchToMidi("A3")).toBe(57);
    expect(pitchToMidi("Bb3")).toBe(58);
    expect(pitchToMidi("Cb4")).toBe(59);
    expect(pitchToMidi("B#3")).toBe(60);
    expect(pitchToMidi("H2")).toBeNull();
    for (let m = 12; m < 120; m++) expect(pitchToMidi(midiToPitch(m))).toBe(m);
  });
  it("ajusta ao tom pelo valor cantado, não pelo arredondado", () => {
    const key = { tonic: "A", mode: "minor" } as const;
    expect(snapToKey(61.4, key)).toBe(62);
    expect(snapToKey(60.6, key)).toBe(60);
    expect(snapToKey(57, key)).toBe(57);
  });
  it("ajusta à grade com força regulável", () => {
    expect(quantizeBeat(1.1, 0.5)).toBe(1);
    expect(quantizeBeat(1.1, 0.5, 0.5)).toBeCloseTo(1.05);
    expect(quantizeBeat(1.1, 0.5, 0)).toBe(1.1);
  });
});

describe("comandos", () => {
  it("usa as notas cantadas e preserva os Hz", () => {
    const r = must(emptySong(), "add_part", { name: "teclado base", instrument: "electric_piano", events_from: "captured" }, sung);
    expect(r.song.parts[0]!.source).toBe("canto");
    expect(r.song.parts[0]!.notes.map((x) => x.sungHz)).toEqual([219.4, 262.8, 331]);
    expect(r.message).toContain("3 notas");
  });
  it("recusa parte cantada sem canto, sem alterar a música", () => {
    const song = emptySong();
    expect(run(song, "add_part", { name: "x", instrument: "piano", events_from: "captured" })).toMatchObject({ ok: false });
    expect(run(song, "add_part", { name: "x", instrument: "drum_kit", events_from: "captured" }, sung)).toMatchObject({ ok: false });
    expect(song).toEqual(emptySong());
  });
  it("faz arpejo no loop inteiro", () => {
    const up = applyPattern(sung.notes, "arpeggio_up", 0.5, 16);
    expect(up).toHaveLength(32);
    expect(up.slice(0, 4).map((x) => x.pitch)).toEqual(["A3", "C4", "E4", "A3"]);
    expect(applyPattern(sung.notes, "arpeggio_updown", 0.5, 4).map((x) => x.pitch)).toEqual(["A3", "C4", "E4", "C4", "A3", "C4", "E4", "C4"]);
    expect(applyPattern([sung.notes[0]!], "arpeggio_updown", 1, 4)).toHaveLength(4);
  });
  it("corrige só a última nota e descarta o Hz antigo", () => {
    const base = must(emptySong(), "add_part", { name: "t", instrument: "piano", events_from: "captured" }, sung).song;
    const r = must(base, "edit_notes", { part_id: base.parts[0]!.id, operation: "shift_note", note_index: -1, semitones: 2 });
    expect(r.song.parts[0]!.notes.map((x) => x.pitch)).toEqual(["A3", "C4", "F#4"]);
    expect(r.song.parts[0]!.notes[2]!.sungHz).toBeUndefined();
    expect(base.parts[0]!.notes[2]!.pitch).toBe("E4");
  });
  it("corta notas que passam do fim do loop", () => {
    const r = must({ ...emptySong(), loopBars: 1 }, "add_part", { name: "t", instrument: "piano", events_from: "written", notes: [{ pitch: "C4", startBeat: 3, beats: 4 }, { pitch: "C4", startBeat: 9, beats: 1 }] });
    expect(r.song.parts[0]!.notes).toMatchObject([{ startBeat: 3, beats: 1 }]);
  });
  it("limita o volume e recusa mix vazio", () => {
    const base = must(emptySong(), "add_part", { name: "t", instrument: "piano", events_from: "captured" }, sung).song;
    const id = base.parts[0]!.id;
    expect(must(base, "mix_part", { part_id: id, volume_change_db: 30 }).song.parts[0]!.volumeDb).toBe(6);
    expect(run(base, "mix_part", { part_id: id })).toMatchObject({ ok: false });
    expect(run(base, "set_instrument", { part_id: id, instrument: "drum_kit" })).toMatchObject({ ok: false });
    expect(run(base, "remove_part", { part_id: "nada" })).toMatchObject({ ok: false });
  });
  it("valida argumentos vindos do modelo", () => {
    expect(parseCommand("apagar_tudo", {})).toMatchObject({ ok: false });
    expect(parseCommand("toString", {})).toMatchObject({ ok: false });
    expect(parseCommand("set_song", { bpm: 900 })).toMatchObject({ ok: false });
    expect(parseCommand("add_part", { name: "x", instrument: "piano", events_from: "written", notes: [{ pitch: "Z9", startBeat: 0, beats: 1 }] })).toMatchObject({ ok: false });
    expect(parseCommand("transport", undefined)).toMatchObject({ ok: false });
  });
  it("gera declarações para o Gemini em JSON puro", () => {
    const tools = toolDeclarations();
    expect(tools).toHaveLength(10);
    expect(JSON.parse(JSON.stringify(tools))).toEqual(tools);
    const add = tools.find((t) => t.name === "add_part")!.parametersJsonSchema as { required: string[] };
    expect(add.required).toEqual(["name", "instrument", "events_from"]);
    expect(JSON.stringify(tools)).not.toMatch(/"(const|default|exclusiveMinimum|\$schema)":/);
    const song = tools.find((t) => t.name === "set_song")!.parametersJsonSchema as { properties: { loop_bars: unknown } };
    expect(song.properties.loop_bars).toMatchObject({ enum: [1, 2, 4, 8] });
  });
});

describe("mix e histórico", () => {
  it("respeita mudo e solo", () => {
    let song = emptySong();
    for (const name of ["a", "b"]) song = must(song, "add_part", { name, instrument: "piano", events_from: "captured" }, sung).song;
    song = must(song, "mix_part", { part_id: song.parts[0]!.id, solo: true }).song;
    expect(song.parts.map((p) => isAudible(p, song))).toEqual([true, false]);
  });
  it("desfaz e refaz; mudança nova apaga o refazer", () => {
    const a = emptySong(); const b = { ...a, bpm: 120 }; const c = { ...a, bpm: 130 };
    let h = commit(commit(startHistory(a), b), c);
    h = undo(h)!; expect(h.present.bpm).toBe(120);
    expect(redo(h)!.present.bpm).toBe(130);
    expect(redo(commit(h, a))).toBeNull();
    expect(undo(startHistory(a))).toBeNull();
  });
});

describe("repetição", () => {
  const beat: Capture = { notes: [], hits: [{ drum: "kick", startBeat: 4, velocity: 1 }, { drum: "snare", startBeat: 5.5, velocity: 1 }] };
  const starts = (events: readonly { startBeat: number }[]) => events.map((e) => e.startBeat);
  const add = (song: Song, args: object) =>
    must(song, "add_part", { name: "Batida", instrument: "drum_kit", events_from: "captured", ...args }, beat).song;

  it("repete a frase cantada no loop inteiro, na mesma posição do compasso", () => {
    expect(starts(add(emptySong(), { repeat_bars: 1 }).parts[0]!.hits)).toEqual([0, 1.5, 4, 5.5, 8, 9.5, 12, 13.5]);
    expect(starts(add(emptySong(), { repeat_bars: 2 }).parts[0]!.hits)).toEqual([4, 5.5, 12, 13.5]);
    expect(starts(add(emptySong(), {}).parts[0]!.hits)).toEqual([4, 5.5]);
  });
  it("mede o tamanho da frase em compassos", () => {
    const at = (...beats: number[]) => phraseBars(beats.map((startBeat) => ({ startBeat })));
    expect([at(), at(0, 3.5), at(5, 7), at(3, 4), at(0, 8), at(0, 31)]).toEqual([0, 1, 1, 2, 4, 8]);
  });
  it("repete uma parte que já existe", () => {
    const song = add(emptySong(), {});
    const id = song.parts[0]!.id;
    expect(must(song, "edit_notes", { part_id: id, operation: "repeat", repeat_bars: 1 }).song.parts[0]!.hits).toHaveLength(8);
  });
  it("aumentar o loop repete as partes; diminuir corta", () => {
    const song = add(emptySong(), {});
    const longer = must(song, "set_song", { loop_bars: 8 }).song;
    expect(starts(longer.parts[0]!.hits)).toEqual([4, 5.5, 20, 21.5]);
    expect(starts(must(song, "set_song", { loop_bars: 1 }).song.parts[0]!.hits)).toEqual([]);
    expect(starts(song.parts[0]!.hits)).toEqual([4, 5.5]);
  });
  it("fala o tom em português", () => {
    expect(must(emptySong(), "set_song", { key: { tonic: "D", mode: "minor" } }).message).toContain("Ré menor");
  });
});
