import { describe, expect, it } from "vitest";
import {
  guessKey, hasKey, isInKey, noteLabel, phraseBars, repeatPhrase, SongSchema,
  applyCommand, applyPattern, commit, emptySong, hzToMidi, isAudible, isSongCommand, midiToPitch, parseCommand, pitchToMidi,
  defaultTimbre, INSTRUMENTS, quantizeBeat, redo, snapToKey, startHistory, TIMBRE_IDS, timbreOf, TIMBRES, timbresOf, toolDeclarations, undo, type ApplyContext, type Capture, type Song,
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
    expect(snapToKey(56.1, key), "Sol sustenido em Lá menor, bem cantado").toBe(56);
    expect(snapToKey(56.4, key), "entre Sol sustenido e Lá").toBe(57);
    expect(snapToKey(56, { tonic: "C", mode: "major" })).not.toBe(56);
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
    expect(tools).toHaveLength(13);
    expect(JSON.parse(JSON.stringify(tools))).toEqual(tools);
    const add = tools.find((t) => t.name === "add_part")!.parametersJsonSchema as { required: string[] };
    expect(add.required).toEqual(["name", "instrument", "events_from"]);
    expect(JSON.stringify(tools)).not.toMatch(/"(const|default|exclusiveMinimum|\$schema)":/);
    const song = tools.find((t) => t.name === "set_song")!.parametersJsonSchema as { properties: { loop_bars: unknown } };
    expect(song.properties.loop_bars).toMatchObject({ enum: [1, 2, 4, 8] });
  });
});

describe("linha da voz", () => {
  const voice: [number, number][][] = [[[0, 57.1], [0.5, 57.3]], [[6, 60], [7, 60.2], [8.5, 60]], [[15.9, 64]]];
  const withVoice = (args: object = {}) => must(emptySong(), "add_part", { name: "Base", instrument: "piano", events_from: "captured", ...args }, { ...sung, voice }).song;
  const voiceOf = (song: Song) => song.parts[0]!.voice;
  it("fica na parte cantada, sem pedaços de um ponto só", () => { expect(voiceOf(withVoice())).toEqual(voice.slice(0, 2)); });
  it("não aparece em bateria nem em parte escrita", () => {
    const hits = [{ drum: "kick" as const, startBeat: 0, velocity: 0.8 }];
    expect(voiceOf(must(emptySong(), "add_part", { name: "B", instrument: "drum_kit", events_from: "captured" }, { notes: [], hits, voice }).song)).toBeUndefined();
    expect(voiceOf(must(emptySong(), "add_part", { name: "B", instrument: "piano", events_from: "written", notes: sung.notes }, { ...sung, voice }).song)).toBeUndefined();
  });
  it("some ao transpor, porque deixaria de combinar com as notas, e é cortada quando o loop encolhe", () => {
    const song = withVoice(), id = song.parts[0]!.id;
    expect(voiceOf(must(song, "edit_notes", { part_id: id, operation: "transpose", semitones: 12 }).song)).toBeUndefined();
    expect(voiceOf(must(song, "set_song", { loop_bars: 2 }).song)).toEqual([voice[0], [[6, 60], [7, 60.2]]]);
    expect(voiceOf(must(song, "set_song", { loop_bars: 8 }).song)).toEqual(voice.slice(0, 2));
  });
  it("música salva antes de ela existir continua válida", () => {
    const { voice: _, ...part } = withVoice().parts[0]!;
    expect(SongSchema.safeParse({ ...withVoice(), parts: [part] }).success).toBe(true);
  });
});

describe("timbres", () => {
  const withPiano = (args: object = {}) => must(emptySong(), "add_part", { name: "Teclado base", instrument: "piano", events_from: "captured", ...args }, sung);

  it("todo instrumento tem de quatro a nove, com nomes que não se repetem", () => {
    for (const instrument of INSTRUMENTS) {
      const own = timbresOf(instrument);
      expect(own.length, instrument).toBeGreaterThanOrEqual(4);
      expect(own.length, instrument).toBeLessThanOrEqual(9);
      expect(new Set(own.map((id) => TIMBRES[id].label)).size).toBe(own.length);
    }
    expect(new Set(TIMBRE_IDS.map((id) => TIMBRES[id].name)).size).toBe(TIMBRE_IDS.length);
  });
  it("músicas antigas, e timbres que não existem ou são de outro instrumento, tocam o padrão", () => {
    const { song } = withPiano();
    const [part] = song.parts;
    const load = (timbre: unknown) => timbreOf(SongSchema.parse({ ...song, parts: [{ ...part, timbre }] }).parts[0]!);
    expect(SongSchema.parse(JSON.parse(JSON.stringify(song)))).toEqual(song);
    expect([undefined, "som_que_saiu", 3, null, "violin"].map(load)).toEqual(Array(5).fill(defaultTimbre("piano")));
    expect(load("bar_piano")).toBe("bar_piano");
  });
  it("troca só o timbre, e o timbre vale mais que o instrumento", () => {
    const { song } = withPiano();
    const id = song.parts[0]!.id;
    const change = (args: object) => must(song, "set_instrument", { part_id: id, ...args });
    expect(change({ timbre: "nylon_guitar" })).toMatchObject({ message: "Teclado base agora toca com violão de nylon.", song: { parts: [{ instrument: "pluck", timbre: "nylon_guitar", notes: song.parts[0]!.notes }] } });
    expect(change({ instrument: "organ", timbre: "cello" }).song.parts[0]).toMatchObject({ instrument: "strings", timbre: "cello" });
    const organ = must(change({ timbre: "cello" }).song, "set_instrument", { part_id: id, instrument: "organ" });
    expect(organ.message).toBe("Teclado base agora toca com órgão de jazz.");
    expect(organ.song.parts[0]!.timbre).toBeUndefined();
    expect(run(song, "set_instrument", { part_id: id })).toMatchObject({ ok: false });
    expect(run(song, "set_instrument", { part_id: id, timbre: "kit_808" })).toMatchObject({ ok: false });
    expect(parseCommand("set_instrument", { part_id: id, timbre: "banjo" })).toMatchObject({ ok: false });
  });
  it("a parte nova já entra com o timbre pedido", () => {
    expect(withPiano({ timbre: "bar_piano" })).toMatchObject({ message: expect.stringContaining("(piano de bar)"), song: { parts: [{ instrument: "piano", timbre: "bar_piano" }] } });
    expect(withPiano({ timbre: "violin" }).song.parts[0]).toMatchObject({ instrument: "strings", timbre: "violin" });
  });
  it("o Helium recebe todos os timbres, cada um com a sua dica", () => {
    const tools = toolDeclarations();
    const schema = (name: string) => tools.find((t) => t.name === name)!.parametersJsonSchema as { required: string[]; properties: { timbre: { enum: string[]; description: string } } };
    for (const name of ["add_part", "set_instrument"]) expect(schema(name).properties.timbre.enum).toEqual(TIMBRE_IDS);
    for (const id of TIMBRE_IDS) expect(schema("add_part").properties.timbre.description).toContain(`${id} (${TIMBRES[id].hint})`);
    expect(schema("set_instrument").required).toEqual(["part_id"]);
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
    const at = (...beats: number[]) => phraseBars(beats.map((startBeat) => ({ startBeat })), 32);
    expect([at(), at(0, 3.5), at(5, 7), at(3, 4), at(0, 8), at(0, 4, 8, 12, 16, 20, 24, 28)]).toEqual([0, 1, 1, 1, 4, 8]);
    expect(at(3.98, 5, 6, 7), "primeira batida adiantada").toBe(1);
    expect(at(2, 3, 4, 5), "começa no meio do compasso").toBe(1);
    expect(at(30, 31, 0, 1), "passa do fim do loop").toBe(1);
    expect(at(28, 30, 0, 2), "dois compassos passando do fim").toBe(2);
    expect(at(0, 2, 4, 7.97), "a última nota é do terceiro compasso").toBe(4);
  });
  it("repete sem buracos quando o canto adianta, começa no meio ou passa do fim", () => {
    const rep = (beats: number[], bars = 1) => starts(repeatPhrase(beats.map((startBeat) => ({ startBeat })), bars, 16));
    expect(rep([3.98, 5, 6, 7])).toEqual([1, 2, 3, 3.98, 5, 6, 7, 7.98, 9, 10, 11, 11.98, 13, 14, 15, 0].sort((a, b) => a - b));
    expect(rep([2, 3, 4, 5])).toEqual(Array.from({ length: 16 }, (_, i) => i));
    expect(rep([14, 15, 0, 1])).toEqual(Array.from({ length: 16 }, (_, i) => i));
    expect(rep([1, 4, 5, 8], 1), "corta no compasso quando a frase é maior").toEqual([1, 5, 9, 13]);
    expect(rep([0, 2, 4, 7.97], 2), "a nota adiantada do compasso 3 não entra").toEqual([0, 2, 4, 8, 10, 12]);
  });
  it("mudar uma nota muda todas as repetições, ou só uma se pedido", () => {
    const phrase: Capture = { hits: [], notes: ["A3", "C4", "E4"].map((pitch, i) => ({ pitch, startBeat: i, beats: 1, velocity: 0.8 })) };
    const song = must(emptySong(), "add_part", { name: "Base", instrument: "piano", events_from: "captured", repeat_bars: 1 }, phrase).song;
    const edit = (args: object) => must(song, "edit_notes", { part_id: song.parts[0]!.id, note_index: -1, ...args }).song.parts[0]!.notes;
    expect(edit({ operation: "shift_note", semitones: 3 }).filter((n) => n.pitch === "G4")).toHaveLength(4);
    expect(edit({ operation: "shift_note", semitones: 3, only_here: true }).filter((n) => n.pitch === "G4")).toHaveLength(1);
    expect(edit({ operation: "delete_note" })).toHaveLength(8);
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

describe("tom pelo canto", () => {
  const sing = (...pitches: string[]): Capture => ({ hits: [], notes: pitches.map((pitch, i) => ({ pitch, startBeat: i, beats: 1, velocity: 0.8 })) });
  const part = { name: "Base", instrument: "piano", events_from: "captured" };

  it("reconhece o tom de melodias comuns", () => {
    const key = (...p: string[]) => guessKey(sing(...p).notes);
    expect(key("E4", "F#4", "G#4", "B4", "A4", "G#4", "F#4", "E4")).toEqual({ tonic: "E", mode: "major" });
    expect(key("C4", "C4", "G4", "G4", "A4", "A4", "G4", "F4", "F4", "E4", "E4", "D4", "D4", "C4")).toEqual({ tonic: "C", mode: "major" });
    expect(key("A3", "C4", "E4", "D4", "C4", "B3", "A3")).toEqual({ tonic: "A", mode: "minor" });
    expect(key("D4", "F4", "A4", "G4", "F4", "E4", "D4")).toEqual({ tonic: "D", mode: "minor" });
    const short = key("A3", "C4", "E4", "D4")!;
    expect(["A3", "C4", "E4", "D4"].every((p) => isInKey(pitchToMidi(p)!, short)), "frase curta: o tom contém o que foi cantado").toBe(true);
    expect(key("A3", "E4")).toBeNull();
  });
  it("o primeiro canto define o tom; depois dele, não muda mais", () => {
    const first = must(emptySong(), "add_part", part, sing("E4", "G#4", "B4", "A4", "G#4", "F#4", "E4"));
    expect(first.song).toMatchObject({ key: { tonic: "E", mode: "major" }, keySet: true });
    expect(first.message).toContain("Mi maior");
    expect(must(first.song, "add_part", part, sing("C4", "E4", "G4", "C4")).song.key.tonic).toBe("E");
  });
  it("duas notas não dizem o tom; o canto seguinte diz, contando com elas", () => {
    const bass = must(emptySong(), "add_part", part, sing("C#2", "G#2", "C#2", "G#2")).song;
    expect(hasKey(bass)).toBe(false);
    const { key } = must(bass, "add_part", part, sing("E4", "F#4", "G#4", "B4", "G#4", "F#4", "E4")).song;
    expect(["C#2", "G#2", "E4", "F#4", "B4"].every((p) => isInKey(pitchToMidi(p)!, key))).toBe(true);
  });
  it("vale o tom em que a tela entendeu o canto", () => {
    const heard: Capture = { ...sing("A3", "C4", "E4", "D4"), key: { tonic: "F", mode: "major" } };
    expect(must(emptySong(), "add_part", part, heard).song.key).toEqual({ tonic: "F", mode: "major" });
  });
  it("sem nenhuma nota, o tom que veio do canto deixa de valer, e o escolhido continua", () => {
    const sung = must(emptySong(), "add_part", part, sing("F4", "A4", "C5", "Bb4", "G4", "F4")).song;
    const remove = { part_id: sung.parts[0]!.id };
    expect(hasKey(must(sung, "remove_part", remove).song)).toBe(false);
    const chosen = must(sung, "set_song", { key: { tonic: "F", mode: "major" } }).song;
    expect(must(chosen, "remove_part", remove).song).toMatchObject({ key: { tonic: "F", mode: "major" }, keySet: true });
  });
  it("respeita o tom que a pessoa escolheu", () => {
    const song = must(emptySong(), "set_song", { key: { tonic: "D", mode: "minor" } }).song;
    expect(must(song, "add_part", part, sing("E4", "G#4", "B4", "E4")).song.key).toEqual({ tonic: "D", mode: "minor" });
  });
});

describe("cuidados", () => {
  it("não dobra a mesma nota no mesmo instante ao ajustar ao tempo", () => {
    const doubled: Capture = { hits: [], notes: [{ pitch: "C4", startBeat: 4, beats: 1, velocity: 0.5 }, { pitch: "C4", startBeat: 4.1, beats: 1, velocity: 0.9 }] };
    const song = must(emptySong(), "add_part", { name: "a", instrument: "piano", events_from: "captured" }, doubled).song;
    expect(must(song, "edit_notes", { part_id: song.parts[0]!.id, operation: "quantize" }).song.parts[0]!.notes).toMatchObject([{ startBeat: 4, velocity: 0.9 }]);
  });
  it("arpejo com notas bem fracas continua válido ao recarregar", () => {
    const quiet: Capture = { hits: [], notes: ["A3", "C4", "E4", "G4", "B4", "D5"].map((pitch) => ({ pitch, startBeat: 0, beats: 1, velocity: 0.05 })) };
    const song = must(emptySong(), "add_part", { name: "a", instrument: "piano", events_from: "captured", pattern: "arpeggio_up" }, quiet).song;
    expect(SongSchema.safeParse(song).success).toBe(true);
  });
  it("pedir o que já está assim não mexe no histórico", () => {
    const h = undo(commit(startHistory(emptySong()), { ...emptySong(), bpm: 120 }))!;
    expect(commit(h, { ...emptySong() })).toBe(h);
  });
  it("fala como a pessoa", () => {
    expect([noteLabel("F#4"), noteLabel("Bb3"), noteLabel("C5")]).toEqual(["Fá♯4", "Lá♯3", "Dó5"]);
    const song = must(emptySong(), "add_part", { name: "bateria", instrument: "drum_kit", events_from: "written", hits: [{ drum: "kick", startBeat: 0 }] });
    expect(song.message).toBe("Adicionei bateria com 1 batida.");
  });
});
