import { INSTRUMENTS, isInKey, isSongCommand, parseCommand, pitchToMidi, type Song } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { OfflineBrain, runTurn } from "../src/index.ts";
import { arrange, chordDegrees } from "../src/arrange.ts";
import { beatboxed, call, context, openStore, songWith, sung } from "./helpers.ts";

const brain = new OfflineBrain();
const note = (pitch: string, startBeat: number, beats = 1) => ({ pitch, startBeat, beats });
const band = songWith([
  call("add_part", { name: "teclado base", instrument: "electric_piano", events_from: "written", notes: [note("A3", 0), note("C4", 1), note("E4", 2)] }),
  call("add_part", { name: "baixo", instrument: "bass_electric", events_from: "written", notes: [note("A1", 0)] }),
  call("add_part", { name: "bateria", instrument: "drum_kit", events_from: "written", hits: [{ drum: "kick", startBeat: 0 }] }),
]);
const decide = (text: string, song: Song = band, extra: object = {}) => brain.decide({ song, context, text, ...extra });

const mix = (part_id: string, args: object) => ({ tool: "mix_part", args: { part_id, ...args } });
const edit = (part_id: string, args: object) => ({ tool: "edit_notes", args: { part_id, ...args } });
const song = (args: object) => ({ tool: "set_song", args });
const undo = { tool: "history", args: { action: "undo" } };
const adds = (name: string, instrument: string, timbre?: string) => ({ tool: "add_part", args: { name, instrument, events_from: "written", ...(timbre && { timbre }) } });
const sound = (part_id: string, instrument: string, timbre: string) => ({ tool: "set_instrument", args: { part_id, instrument, timbre } });

describe("frases em português, com teclado, baixo e bateria na música", () => {
  it.each<[string, object[]]>([
    ["Coloca o andamento em cento e vinte", [song({ bpm: 120 })]],
    ["põe 95 bpm, por favor", [song({ bpm: 95 })]],
    ["Acelera um pouco", [song({ bpm: 116 })]],
    ["Mais devagar!", [song({ bpm: 99 })]],
    ["Muda o tom para Ré menor", [song({ key: { tonic: "D", mode: "minor" } })]],
    ["quero em si bemol maior", [song({ key: { tonic: "A#", mode: "major" } })]],
    ["muda o tom para dó", [song({ key: { tonic: "C", mode: "minor" } })]],
    ["deixa o loop com oito compassos", [song({ loop_bars: 8 })]],
    ["Aumenta o baixo", [mix("baixo", { volume_change_db: 5 })]],
    ["abaixa um pouquinho a bateria", [mix("bateria", { volume_change_db: -3 })]],
    ["deixa o baixo mais baixo", [mix("baixo", { volume_change_db: -5 })]],
    ["o teclado bem mais alto", [mix("teclado-base", { volume_change_db: 9 })]],
    ["abaixa o baixo e a bateria", [mix("baixo", { volume_change_db: -5 }), mix("bateria", { volume_change_db: -5 })]],
    ["tira a bateria", [mix("bateria", { muted: true })]],
    ["volta com a bateria", [mix("bateria", { muted: false })]],
    ["só o baixo", [mix("baixo", { solo: true })]],
    ["deixa o teclado mais quente", [mix("teclado-base", { darkness: 0.3 })]],
    ["o teclado base menos escuro", [mix("teclado-base", { darkness: 0 })]],
    ["coloca bastante reverb no teclado", [mix("teclado-base", { reverb: 0.55 })]],
    ["põe eco no baixo e tira o reverb da bateria", [mix("baixo", { echo: 0.25 }), mix("bateria", { reverb: 0 })]],
    ["não quero mais o baixo", [mix("baixo", { muted: true })]],
    ["Não quero mais baixo", [mix("baixo", { muted: true })]],
    ["não quero bateria", [mix("bateria", { muted: true })]],
    ["eu não quero o baixo e a bateria", [mix("baixo", { muted: true }), mix("bateria", { muted: true })]],
    ["não quero mais eco no teclado", [mix("teclado-base", { echo: 0 })]],
    ["apaga a bateria, não quero mais ela", [{ tool: "remove_part", args: { part_id: "bateria" } }]],
    ["não, abaixa o baixo", [mix("baixo", { volume_change_db: -5 })]],
    ["tira tudo menos a bateria", [mix("teclado-base", { muted: true }), mix("baixo", { muted: true })]],
    ["tira tudo, menos a bateria e o baixo", [mix("teclado-base", { muted: true })]],
    ["abaixa tudo exceto o teclado base e acelera", [mix("baixo", { volume_change_db: -5 }), mix("bateria", { volume_change_db: -5 }), song({ bpm: 121 })]],
    ["apaga todos menos o baixo", [{ tool: "remove_part", args: { part_id: "teclado-base" } }, { tool: "remove_part", args: { part_id: "bateria" } }]],
    ["toca tudo menos o baixo", [mix("baixo", { muted: true })]],
    ["deixa o teclado mais escuro, menos reverb", [mix("teclado-base", { darkness: 0.3 }), mix("teclado-base", { reverb: 0 })]],
    ["apaga o baixo", [{ tool: "remove_part", args: { part_id: "baixo" } }]],
    ["sobe o teclado uma oitava", [edit("teclado-base", { operation: "transpose", semitones: 12 })]],
    ["desce o baixo meio tom", [edit("baixo", { operation: "transpose", semitones: -1 })]],
    ["o teclado mais agudo", [edit("teclado-base", { operation: "transpose", semitones: 12 })]],
    ["sobe a música um tom", [edit("teclado-base", { operation: "transpose", semitones: 2 }), edit("baixo", { operation: "transpose", semitones: 2 }), song({ key: { tonic: "B", mode: "minor" } })]],
    ["a última nota do teclado mais aguda", [edit("teclado-base", { operation: "shift_note", note_index: -1, semitones: 1 })]],
    ["apaga a segunda nota do teclado", [edit("teclado-base", { operation: "delete_note", note_index: 1 })]],
    ["troca o teclado por um órgão", [{ tool: "set_instrument", args: { part_id: "teclado-base", instrument: "organ" } }]],
    ["transforma o teclado em arpejo", [edit("teclado-base", { operation: "arpeggiate", pattern: "arpeggio_updown" })]],
    ["ajusta o teclado ao tempo", [edit("teclado-base", { operation: "quantize" })]],
    ["a última nota do teclado, desce ela um tom", [edit("teclado-base", { operation: "shift_note", note_index: -1, semitones: -2 })]],
    ["a última nota do teclado mais grave e abaixa o baixo", [edit("teclado-base", { operation: "shift_note", semitones: -2 }), mix("baixo", { volume_change_db: -5 })]],
    ["o baixo ficou torto, acerta no tempo", [edit("baixo", { operation: "quantize" })]],
    ["as notas do teclado mais compridas", [edit("teclado-base", { operation: "stretch", factor: 1.5 })]],
    ["muda o teclado para um arpejo descendo", [edit("teclado-base", { operation: "arpeggiate", pattern: "arpeggio_down" })]],
    ["o baixo com som de sintetizador", [{ tool: "set_instrument", args: { part_id: "baixo", instrument: "bass_synth" } }]],
    ["para um pouquinho", [{ tool: "transport", args: { action: "pause" } }]],
    ["cria uma melodia de órgão", [adds("órgão", "organ")]],
    ["Desfaz", [undo]],
    ["não era isso", [undo]],
    ["desfaz as duas últimas", [undo, undo]],
    ["refaz", [{ tool: "history", args: { action: "redo" } }]],
    ["toca", [{ tool: "transport", args: { action: "play" } }]],
    ["para a música", [{ tool: "transport", args: { action: "pause" } }]],
    ["toca do começo", [{ tool: "transport", args: { action: "restart" } }]],
    ["coloca umas cordas", [adds("cordas", "strings")]],
    ["quero um piano com eco", [adds("piano", "piano"), mix("piano", { echo: 0.25 })]],
    ["uma linha de baixo sintetizado", [adds("baixo sintetizado", "bass_synth")]],
    ["adiciona outro teclado", [adds("teclado 2", "electric_piano")]],
    ["faz um violão dedilhado em mi menor", [song({ key: { tonic: "E", mode: "minor" } }), adds("violão", "pluck")]],
  ])("%s", async (text, expected) => {
    const { calls } = await decide(text);
    expect(calls).toHaveLength(expected.length);
    expect(calls).toMatchObject(expected);
    for (const { tool, args } of calls) expect(parseCommand(tool, args)).toMatchObject({ ok: true });
  });

  it.each<[string, object[]]>([
    ["quero um piano de bar", [adds("piano", "piano", "bar_piano")]],
    ["põe um violino", [adds("violino", "strings", "violin")]],
    ["coloca um coro bem baixinho", [adds("coro", "voices"), mix("coro", { volume_change_db: -9 })]],
    ["quero um coral feminino", [adds("coral", "voices", "women_choir")]],
    ["um coral gospel", [adds("coral", "voices", "gospel_choir")]],
    ["um sax tenor", [adds("saxofone", "saxophone", "tenor_sax")]],
    ["um saxofone mais alto", [adds("saxofone", "saxophone"), mix("saxofone", { volume_change_db: 5 })]],
    ["coloca uma flauta doce", [adds("flauta", "flute", "recorder")]],
    ["coloca umas flautas", [adds("flautas", "flute")]],
    ["um trompete com surdina", [adds("trompete", "brass", "muted_trumpet")]],
    ["um naipe de metais", [adds("metais", "brass", "brass_section")]],
    ["um clarinete", [adds("clarinete", "woodwinds", "clarinet")]],
    ["uma gaita", [adds("gaita", "woodwinds", "harmonica")]],
    ["uma guitarra de jazz", [adds("guitarra", "pluck", "jazz_guitar")]],
    ["troca o teclado por um sax soprano", [sound("teclado-base", "saxophone", "soprano_sax")]],
    ["muda o teclado para um coral feminino", [sound("teclado-base", "voices", "women_choir")]],
    ["quero um baixo ácido", [adds("baixo 2", "bass_synth", "acid_bass")]],
    ["uma guitarra com distorção e um violão de aço", [adds("guitarra", "pluck", "distortion_guitar"), adds("violão", "pluck", "steel_guitar")]],
    ["um pad escuro", [adds("pad", "synth_pad", "dark_pad")]],
    ["um piano elétrico dos anos oitenta", [adds("teclado 2", "electric_piano", "ep_80s")]],
    ["quero um piano elétrico de cauda", [adds("piano", "piano", "electric_grand")]],
    ["uma sanfona", [adds("sanfona", "organ", "accordion")]],
    ["uma bateria 808", [adds("bateria 2", "drum_kit", "kit_808")]],
    ["quero um 808", [adds("baixo sintetizado", "bass_synth", "sub_bass")]],
    ["troca o teclado por violão", [sound("teclado-base", "pluck", "nylon_guitar")]],
    ["troca o teclado por um violão de aço", [sound("teclado-base", "pluck", "steel_guitar")]],
    ["muda o som do teclado para um órgão de igreja", [sound("teclado-base", "organ", "church_organ")]],
    ["bateria 808", [sound("bateria", "drum_kit", "kit_808")]],
    ["muda a bateria para 808", [sound("bateria", "drum_kit", "kit_808")]],
    ["coloca a bateria acústica", [sound("bateria", "drum_kit", "acoustic_kit")]],
    ["deixa o baixo mais ácido", [sound("baixo", "bass_synth", "acid_bass")]],
    ["o baixo com palheta", [sound("baixo", "bass_electric", "pick_bass")]],
    ["muda o baixo para slap e abaixa a bateria", [sound("baixo", "bass_electric", "slap_bass"), mix("bateria", { volume_change_db: -5 })]],
    ["outro timbre no baixo", [sound("baixo", "bass_electric", "pick_bass")]],
    ["quero outro som no baixo", [sound("baixo", "bass_electric", "pick_bass")]],
    ["muda para o próximo timbre do baixo", [sound("baixo", "bass_electric", "pick_bass")]],
    ["som de 808 na bateria", [sound("bateria", "drum_kit", "kit_808")]],
    ["quero violinos em pizzicato", [adds("violinos", "strings", "pizzicato")]],
    ["muda o som do teclado", [sound("teclado-base", "electric_piano", "wurlitzer")]],
    ["troca o timbre da bateria", [sound("bateria", "drum_kit", "kit_808")]],
  ])("timbre: %s", async (text, expected) => {
    for (const spoken of [text, text.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase()]) {
      const { calls } = await decide(spoken);
      expect(calls).toHaveLength(expected.length);
      expect(calls).toMatchObject(expected);
      for (const { tool, args } of calls) expect(parseCommand(tool, args)).toMatchObject({ ok: true });
    }
  });

  it("o próximo timbre dá a volta e não troca de instrumento", async () => {
    let current = band;
    const heard = new Set<string>();
    for (let i = 0; i < 7; i++) {
      current = songWith((await decide("outro timbre no baixo", current)).calls, current);
      heard.add(current.parts[1]!.timbre!);
    }
    expect(heard.size).toBe(6);
    expect(current.parts[1]).toMatchObject({ instrument: "bass_electric", timbre: "pick_bass" });
  });

  it("um pedido sem instrumento muda o timbre da parte escolhida", async () => {
    const selected = { context: { ...context, selectedPartId: "baixo" } };
    expect((await decide("outro timbre", band, selected)).calls).toMatchObject([sound("baixo", "bass_electric", "pick_bass")]);
    expect((await decide("deixa mais ácido", band, selected)).calls).toMatchObject([sound("baixo", "bass_synth", "acid_bass")]);
    expect((await decide("outro timbre"))).toMatchObject({ calls: [], text: expect.stringMatching(/Em qual parte/) });
    expect((await decide("gostei do baixo ácido"))).toMatchObject({ calls: [], text: expect.stringMatching(/Sem a chave/) });
    expect((await decide("deixa o órgão mais de igreja"))).toMatchObject({ calls: [] });
  });

  it("explica o que não dá para fazer, sem inventar", async () => {
    const cases: [string, RegExp][] = [
      ["abaixa as cordas", /Não achei cordas/], ["velocidade 500", /50 a 220/], ["loop de 3 compassos", /1, 2, 4 ou 8/],
      ["muda o andamento", /Para quantos BPM/], ["muda aquela nota", /Qual nota/], ["sobe a bateria uma oitava", /não tem notas/], ["qual é o tom?", /Lá menor, a 110 BPM/],
      ["deixa mais quente", /Em qual parte\? A música tem: teclado base, baixo, bateria/], ["bom dia", /Sem a chave do Gemini/], ["gostei do teclado", /Sem a chave/],
      ["não quero mais as cordas", /Não achei cordas/], ["tira tudo menos a guitarra", /Não achei guitarra/], ["tira tudo menos o que eu cantei", /quem fica de fora/],
    ];
    for (const [text, message] of cases) expect(await decide(text)).toMatchObject({ calls: [], text: expect.stringMatching(message) });
    expect((await decide("abaixa o baixo e tira as cordas")).calls).toMatchObject([mix("baixo", {}), { tool: "ask_user", args: { question: "Não achei cordas na música." } }]);
  });

  it("não arrisca o contrário quando o pedido tem um “não” que não entende", async () => {
    for (const text of ["não abaixa o baixo", "não tira a bateria", "não quero o teclado tão escuro", "abaixa tudo mas não a bateria", "não mexe no baixo e aumenta o teclado", "nunca mais toca a bateria"]) {
      expect(await decide(text, band, { capture: sung })).toEqual({ calls: [], text: expect.stringMatching(/Sem a chave do Gemini.*“não”/) });
    }
  });

  it("usa a parte selecionada quando nenhuma é citada", async () => {
    const selected = { context: { ...context, selectedPartId: "bateria" } };
    expect((await decide("mais alto", band, selected)).calls).toMatchObject([mix("bateria", { volume_change_db: 5 })]);
    expect((await decide("mais alto")).calls).toHaveLength(3);
  });
});

describe("canto no modo sem chave", () => {
  it("usa as notas e batidas captadas em vez de escrever", async () => {
    const keys = (await decide("quero um teclado base, com arpejo, dedilhando assim", undefined, { capture: sung })).calls;
    expect(keys).toEqual([{ tool: "add_part", args: { name: "teclado base 2", instrument: "electric_piano", events_from: "captured", repeat_bars: 1 } }]);
    expect((await decide("a batida é assim", undefined, { capture: beatboxed })).calls).toEqual([call("add_part", { name: "bateria 2", instrument: "drum_kit", events_from: "captured", repeat_bars: 1 })]);
    expect((await decide("refaz o baixo assim", undefined, { capture: sung })).calls).toEqual([call("replace_part_events", { part_id: "baixo", events_from: "captured", repeat_bars: 1 })]);
    expect((await decide("transforma o que eu cantei num arpejo de piano", undefined, { capture: sung })).calls).toEqual([call("add_part", { name: "piano", instrument: "piano", events_from: "captured", repeat_bars: 1, pattern: "arpeggio_updown" })]);
    expect((await decide("troca a bateria por essa aqui", undefined, { capture: beatboxed })).calls).toEqual([call("replace_part_events", { part_id: "bateria", events_from: "captured", repeat_bars: 1 })]);
    expect((await decide("lá lá lá", undefined, { capture: sung })).calls).toMatchObject([{ tool: "add_part", args: { events_from: "captured" } }]);
  });

  it("não repete quando a pessoa quer só naquele ponto", async () => {
    const [once] = (await decide("coloca essa batida só no final", undefined, { capture: beatboxed })).calls;
    expect(once!.args).not.toHaveProperty("repeat_bars");
  });

  it("pede só o canto, e diz qual botão apertar, quando a pessoa quer mostrar", async () => {
    for (const text of ["um teclado base, com arpejo, dedilhando assim", "uma bateria assim: tum tá tum", "vou cantar um baixo", "abaixa a bateria e coloca um baixo assim", "tira o teclado e refaz o baixo assim"]) {
      const needs_capture = text.startsWith("uma bateria") ? "beat" : "melody";
      expect((await decide(text)).calls).toMatchObject([{ tool: "ask_user", args: { question: expect.stringContaining("Aperte “Cantar”"), needs_capture } }]);
    }
    expect((await decide("uma bateria assim", undefined, { capture: sung })).calls).toMatchObject([{ tool: "ask_user", args: { needs_capture: "beat" } }]);
  });

  it("áudio sem texto pede a chave, em uma frase", async () => {
    const r = await brain.decide({ song: band, context, audio: { mimeType: "audio/wav", base64: "AAAA" }, capture: sung });
    expect(r).toEqual({ calls: [], text: "Para eu entender a sua voz, falta colocar a chave do Gemini em GEMINI_API_KEY, no arquivo .env." });
  });
});

describe("partes escritas sem IA", () => {
  const keys = [{ tonic: "A", mode: "minor" }, { tonic: "F#", mode: "major" }, { tonic: "D#", mode: "minor" }] as const;

  it("ficam no tom, enchem o loop e passam pelas regras da música", () => {
    for (const key of keys) for (const loopBars of [1, 2, 4, 8] as const) for (const instrument of INSTRUMENTS) for (const style of ["", "disco", "calma, com acordes", "um naipe de metais", "um trombone"]) {
      const start: Song = { schema: 1, bpm: 110, key, loopBars, parts: [] };
      const parsed = parseCommand("add_part", { name: "x", instrument, events_from: "written", ...arrange(instrument, start, style) });
      expect(parsed.ok && isSongCommand(parsed.command)).toBe(true);
      const part = songWith([call("add_part", (parsed as { command: { args: unknown } }).command.args)], start).parts[0]!;
      const starts = [...part.notes, ...part.hits].map((e) => e.startBeat);
      for (let bar = 0; bar < loopBars; bar++) expect(starts.some((s) => s >= bar * 4 && s < bar * 4 + 4)).toBe(true);
      expect(Math.max(...starts)).toBeLessThan(loopBars * 4);
      for (const n of part.notes) expect(isInKey(pitchToMidi(n.pitch)!, key)).toBe(true);
    }
  });

  it("o baixo segue os acordes que já tocam", () => {
    const chords = songWith([call("add_part", {
      name: "teclado", instrument: "piano", events_from: "written",
      notes: [["D3", 0], ["F3", 0], ["A3", 0], ["E3", 4], ["G3", 4], ["B3", 4]].map(([pitch, at]) => note(pitch as string, at as number, 4)),
    })]);
    expect(chordDegrees(chords)).toEqual([3, 4, 2, 6]);
    expect(arrange("bass_electric", chords, "").notes!.filter((n) => n.startBeat % 4 === 0).map((n) => n.pitch)).toEqual(["D2", "E1", "C2", "G1"]);
  });

  it("acordes oitavados têm cada nota também uma oitava acima", () => {
    const pitches = (request: string) => arrange("voices", band, request).notes!.filter((n) => n.startBeat === 0).map((n) => pitchToMidi(n.pitch)!);
    const plain = pitches("um coral angelical");
    expect(pitches("um coral angelical com acordes oitavados").toSorted((a, b) => a - b)).toEqual([...plain, ...plain.map((m) => m + 12)]);
  });

  it("monta uma música inteira do zero, pedido a pedido", async () => {
    const store = await openStore();
    for (const text of ["quero um teclado base", "um baixo acompanhando", "bateria de disco", "abaixa a bateria", "muda pra 118 bpm"]) {
      const r = await runTurn({ brain, store }, { text, context });
      expect(r).toMatchObject({ brain: "offline", canUndo: true });
      expect(r.actions.every((a) => a.ok)).toBe(true);
    }
    expect(store.song.parts.map((p) => p.id)).toEqual(["teclado-base", "baixo", "bateria"]);
    expect(store.song.bpm).toBe(118);
    expect(store.history.past).toHaveLength(5);
  });
});

describe("seções por escrito", () => {
  /** Faz os pedidos em ordem e resume a música: seção, compassos e quem toca. */
  async function structure(texts: string[], ctx: object = {}) {
    const store = await openStore();
    await store.update((history) => ({ history: { ...history, present: band }, result: null }));
    let last;
    for (const text of texts) last = await runTurn({ brain, store }, { text, context: { ...context, ...ctx } });
    expect(last!.actions.filter((a) => !a.ok)).toEqual([]);
    const { sections = [], parts } = store.song;
    return { last: last!, parts, sections: sections.map((s) => `${s.id} ${s.bars}: ${parts.filter((p) => !s.silent.includes(p.id)).map((p) => p.name.split(" ")[0]).join(" ")}`) };
  }
  const ALL = "teclado baixo bateria";

  it.each<[string, string[], string[]]>([
    ["a parte nova só no refrão divide a música", ["coloca um coral angelical só no refrão"], [`verso 8: ${ALL}`, `refrao 8: ${ALL} coral`]],
    ["o pedido em duas metades", ["coloca um coral", "coloca o coral, só no refrão"], [`verso 8: ${ALL}`, `refrao 8: ${ALL} coral`]],
    ["entra só no refrão, sem dizer coloca", ["o coral entra só no refrão"], [`verso 8: ${ALL}`, `refrao 8: ${ALL} coral`]],
    ["a estrutura com os nomes", ["divide a música em introdução, verso, refrão, verso e refrão"], ["introducao 4: teclado", "verso 8: teclado baixo", `refrao 8: ${ALL}`, "verso-2 8: teclado baixo", `refrao-2 8: ${ALL}`]],
    ["a estrutura com os tamanhos", ["quero uma introdução de quatro compassos, um verso de 16 e um refrão de 12"], ["introducao 4: teclado", "verso 16: teclado baixo", `refrao 12: ${ALL}`]],
    ["a estrutura de costume", ["monta a estrutura da música"], ["introducao 4: teclado", "verso 8: teclado baixo", `refrao 8: ${ALL}`, "verso-2 8: teclado baixo", `refrao-2 8: ${ALL}`, "final 4: teclado"]],
    ["quem entra depois", ["divide em introdução, verso e refrão", "o baixo entra depois do verso"], ["introducao 4: teclado", "verso 8: teclado", `refrao 8: ${ALL}`]],
    ["duas partes saem do mesmo lugar", ["o coral entra no refrão", "tira o baixo e a bateria do verso"], ["verso 8: teclado", `refrao 8: ${ALL} coral`]],
    ["uma parte sai de dois lugares", ["divide em introdução, verso e refrão", "tira o teclado da introdução e do refrão"], ["introducao 4: ", "verso 8: teclado baixo", "refrao 8: baixo bateria"]],
    ["só estas partes na seção", ["divide em verso e refrão", "no verso, só o teclado e a bateria"], ["verso 8: teclado bateria", `refrao 8: ${ALL}`]],
    ["tudo menos uma", ["divide em verso e refrão", "tira tudo menos o baixo do verso"], ["verso 8: baixo", `refrao 8: ${ALL}`]],
    ["qual dos refrões", ["divide em refrão, verso e refrão", "a bateria não toca no segundo refrão"], [`refrao 8: ${ALL}`, "verso 8: teclado baixo", "refrao-2 8: teclado baixo"]],
    ["mais uma seção, antes do final", ["divide em verso, refrão e final", "coloca uma ponte de 4 compassos depois do refrão"], ["verso 8: teclado baixo", `refrao 8: ${ALL}`, "ponte 4: teclado baixo", "final 4: teclado"]],
    ["o tamanho, a cópia e o lugar", ["divide em verso e refrão", "refrão com 16 compassos", "duplica o verso", "move o refrão para antes do verso"], [`refrao 16: ${ALL}`, "verso 8: teclado baixo", "verso-2 8: teclado baixo"]],
    ["tira uma seção", ["divide em introdução, verso e refrão", "apaga a introdução"], ["verso 8: teclado baixo", `refrao 8: ${ALL}`]],
    ["volta a ser um loop", ["divide em verso e refrão", "tira as seções"], []],
    ["volta a ser um loop, em outras palavras", ["divide em verso e refrão", "volta a ser um loop só"], []],
    ["desfaz a divisão, mesmo depois de outra mudança", ["divide em verso e refrão", "abaixa o baixo", "desfaz a divisão"], []],
    ["virada no final não é uma seção", ["coloca uma bateria com uma viradinha no final"], []],
    ["só entra ali não cala os outros", ["divide em verso e refrão", "a bateria só entra no refrão"], ["verso 8: teclado baixo", `refrao 8: ${ALL}`]],
    ["só toca a bateria cala os outros", ["divide em verso e refrão", "no refrão só toca a bateria"], ["verso 8: teclado baixo", "refrao 8: bateria"]],
    ["um nome novo ao lado de um que existe não refaz a divisão", ["divide em verso, refrão e final", "coloca uma ponte entre o refrão e o final", "renomeia o verso para estrofe", "troca o final por um interlúdio"], ["verso 8: teclado baixo", `refrao 8: ${ALL}`, "ponte 8: teclado baixo", "final 4: teclado"]],
    ["duas seções de uma vez", ["divide em verso e refrão", "coloca uma ponte e um final"], ["verso 8: teclado baixo", `refrao 8: ${ALL}`, "ponte 8: teclado baixo", "final 4: teclado"]],
    ["um tamanho para cada", ["divide em verso e refrão", "refrão com 4 compassos e verso com 16 compassos"], ["verso 16: teclado baixo", `refrao 4: ${ALL}`]],
    ["o lugar vale para o trecho seguinte", ["divide em verso e refrão", "no verso entra a bateria e sai o baixo"], ["verso 8: teclado bateria", `refrao 8: ${ALL}`]],
    ["antes do refrão", ["divide em introdução, verso e refrão", "o baixo não toca antes do refrão"], ["introducao 4: teclado", "verso 8: teclado", `refrao 8: ${ALL}`]],
    ["copia um só", ["divide em verso, refrão e final", "copia o refrão para o final"], ["verso 8: teclado baixo", `refrao 8: ${ALL}`, `refrao-2 8: ${ALL}`, "final 4: teclado"]],
    ["tira o que ninguém quer mais", ["divide em verso, refrão e final", "não quero mais o final"], ["verso 8: teclado baixo", `refrao 8: ${ALL}`]],
  ])("%s", async (_, texts, expected) => { expect((await structure(texts)).sections).toEqual(expected); });

  it("vai até uma seção, repete e volta à música inteira", async () => {
    const divide = "divide em introdução, verso e refrão";
    expect((await structure([divide, "vai para o refrão"])).last).toMatchObject({ transport: "play", section: "refrao", say: "Tocando a partir do Refrão." });
    expect((await structure([divide, "repete só a introdução"])).last).toMatchObject({ transport: "play", section: "introducao", repeat: true, say: "Repetindo só a Introdução." });
    expect((await structure([divide, "toca a música inteira"])).last).toMatchObject({ transport: "restart", repeat: false });
    expect((await structure([divide, "que seções a música tem?"])).last.say).toBe("A música tem: Introdução, Verso e Refrão.");
  });
  it.each<[string, string]>([
    ["refaz o baixo no refrão", "valem para a música inteira"], ["gostei do baixo no refrão", "valem para a música inteira"], ["quero menos bateria no refrão", "valem para a música inteira"],
    ["apaga a última nota do teclado no refrão", "valem para a música inteira"], ["coloca uma virada de bateria no final do refrão", "valem para a música inteira"],
    ["quero o refrão em dó maior", "O tom vale para a música inteira"], ["não apaga o refrão", "me confundo"], ["não tira a bateria do refrão", "me confundo"], ["para de tocar o verso", "Tocando a partir do Verso"],
  ])("“%s” não muda a música", async (text, say) => {
    const before = await structure(["divide em verso e refrão"]), after = await structure(["divide em verso e refrão", text]);
    expect(after.last.say).toContain(say);
    expect(after.sections).toEqual(before.sections);
    expect(after.parts).toEqual(before.parts);
  });
  it("não inventa o que não dá para fazer", async () => {
    expect((await structure(["divide em verso e refrão", "aumenta o baixo no refrão"])).last.say).toContain("valem para a música inteira");
    expect((await structure(["divide em verso e refrão", "tira o baixo da ponte"])).last.say).toBe("Não achei Ponte na música. Ela tem: Verso e Refrão. Para criar, diga “acrescenta uma ponte”.");
    expect((await structure(["divide em verso e refrão", "o segundo verso com 16 compassos"])).last.say).toBe("Não achei essa seção. A música tem: Verso e Refrão.");
    expect((await structure(["apaga o refrão"])).last.say).toContain("ainda não tem seções");
  });
  it.each(["uma introdução", "um pré-refrão", "uma ponte", "um interlúdio", "um final"])("o que a mensagem sugere funciona: acrescenta %s", async (name) => {
    expect((await structure(["divide em verso e refrão", `acrescenta ${name}`])).last.song.sections!.map((s) => s.name.toLowerCase())).toContain(name.split(" ")[1]);
  });
  it("com uma seção se repetindo, a parte nova entra só nela", async () => {
    const here = { sectionId: "verso", repeating: true };
    expect((await structure(["divide em verso e refrão", "coloca uma flauta"], here)).sections[1]).toBe(`refrao 8: ${ALL}`);
    expect((await structure(["divide em verso e refrão", "coloca uma flauta na música inteira"], here)).sections[1]).toBe(`refrao 8: ${ALL} flauta`);
    expect((await structure(["divide em verso e refrão", "coloca uma flauta nessa seção"], { sectionId: "refrao" })).sections).toEqual(["verso 8: teclado baixo", `refrao 8: ${ALL} flauta`]);
  });
  it("o canto que vai para o refrão continua se repetindo no loop", async () => {
    const { calls } = await decide("uma guitarra assim só no refrão", band, { capture: sung });
    expect(calls.at(-1)).toMatchObject({ tool: "add_part", args: { events_from: "captured", repeat_bars: 1, sections: ["refrao"] } });
  });
});
