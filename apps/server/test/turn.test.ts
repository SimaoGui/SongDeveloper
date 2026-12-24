import { describe, expect, it } from "vitest";
import { BrainError, CancelledError, OfflineBrain, runCommand, runTurn, SongStore, type BrainInput } from "../src/index.ts";
import { bass, beatboxed, breakDisk, call, context, fakeBrain, openStore, sung, temporaryDir } from "./helpers.ts";

const usage = { inputTokens: 100, outputTokens: 10, usd: 0.001 };

describe("pedido da pessoa", () => {
  it("aplica várias funções como uma única versão", async () => {
    const store = await openStore();
    const brain = fakeBrain({ calls: [bass(), call("mix_part", { part_id: "baixo", volume_change_db: -8 }), call("set_song", { bpm: 120 })], usage });
    const r = await runTurn({ brain, store }, { text: "um baixo bem baixinho a 120", context });
    expect(r.actions.map((a) => a.ok)).toEqual([true, true, true]);
    expect(r.song).toMatchObject({ bpm: 120, parts: [{ id: "baixo", volumeDb: -14 }] });
    expect(r).toMatchObject({ brain: "helium", canUndo: true, canRedo: false, usage });
    expect(r.say).toContain("Adicionei baixo");
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);

    const undone = await runCommand({ brain, store }, call("history", { action: "undo" }));
    expect(undone).toMatchObject({ song: { bpm: 110, parts: [] }, canUndo: false, canRedo: true });
    const redone = await runCommand({ brain, store }, call("history", { action: "redo" }));
    expect(redone.song).toEqual(r.song);
  });

  it("guarda o canto exatamente como foi medido e não o entrega como tarefa ao modelo", async () => {
    const store = await openStore();
    const brain = fakeBrain({ calls: [call("add_part", { name: "teclado base", instrument: "electric_piano", events_from: "captured" })] });
    const r = await runTurn({ brain, store }, { text: "um teclado assim", capture: sung, context });
    expect(r.song.parts[0]).toMatchObject({ source: "canto" });
    expect(r.song.parts[0]!.notes).toEqual(sung.notes);
    expect(r.actions[0]!.args).not.toHaveProperty("notes");
  });

  it("guarda as batidas da boca exatamente como foram medidas", async () => {
    const store = await openStore();
    const brain = fakeBrain({ calls: [call("add_part", { name: "bateria", instrument: "drum_kit", events_from: "captured" })] });
    const r = await runTurn({ brain, store }, { text: "assim", capture: beatboxed, context });
    expect(r.song.parts[0]!.hits).toEqual(beatboxed.hits);
  });

  it("trata tocar, perguntar e pedir o canto sem criar versão", async () => {
    const store = await openStore();
    const brain = fakeBrain(
      { calls: [call("transport", { action: "restart" })] },
      { calls: [call("ask_user", { question: "Pode cantar o baixo?", needs_capture: "melody" })] },
      { calls: [call("ask_user", { question: "Qual teclado?" })] },
    );
    const request = { text: "x", context };
    expect(await runTurn({ brain, store }, request)).toMatchObject({ transport: "restart", canUndo: false, say: "Voltei para o começo." });
    expect(await runTurn({ brain, store }, request)).toMatchObject({ question: "Pode cantar o baixo?", say: "Pode cantar o baixo?", needsCapture: "melody", canUndo: false });
    const plain = await runTurn({ brain, store }, request);
    expect(plain.question).toBe("Qual teclado?");
    expect(plain.needsCapture).toBeUndefined();
  });

  it("cria as seções e a parte que toca só em uma delas no mesmo pedido", async () => {
    const store = await openStore();
    const brain = fakeBrain({ calls: [
      bass(),
      call("set_sections", { sections: [{ name: "Verso", bars: 8, parts: ["baixo"] }, { name: "Refrão", bars: 8 }] }),
      call("add_part", { name: "coral", instrument: "voices", events_from: "written", notes: [{ pitch: "A3", startBeat: 0, beats: 4 }], sections: ["refrao"] }),
      call("transport", { action: "play", section_id: "refrao", repeat: true }),
    ] });
    // Outro pedido ficou com o nome "baixo": a lista de quem toca acompanha o id de verdade.
    store.reservedIds.add("baixo");
    const r = await runTurn({ brain, store }, { text: "x", context });
    expect(r.actions.every((a) => a.ok)).toBe(true);
    expect(r.song.parts.map((p) => p.id)).toEqual(["baixo-2", "coral"]);
    expect(r.song.sections).toMatchObject([{ id: "verso", silent: ["coral"] }, { id: "refrao", silent: [] }]);
    expect(r).toMatchObject({ transport: "play", section: "refrao", repeat: true });
    const lost = await runCommand({ brain, store }, call("transport", { action: "play", section_id: "ponte" })).catch((e: Error) => e.message);
    expect(lost).toContain("Não achei a seção");
  });

  it("devolve o texto do modelo ou uma pergunta padrão quando nada foi chamado", async () => {
    const store = await openStore();
    const brain = fakeBrain({ text: "Está em Lá menor." }, {});
    expect(await runTurn({ brain, store }, { text: "que tom é esse?", context })).toMatchObject({ say: "Está em Lá menor.", actions: [] });
    const empty = await runTurn({ brain, store }, { text: "hã", context });
    expect(empty.question).toBe("Não entendi. O que você quer mudar na música?");
    expect(empty.say).toBe(empty.question);
  });

  it("desfaz pela voz, e só avisa quando não há o que desfazer", async () => {
    const store = await openStore();
    const undo = call("history", { action: "undo" });
    const brain = fakeBrain({ calls: [bass()] }, { calls: [call("set_song", { bpm: 90 })] }, { calls: [undo, undo] }, { calls: [undo] });
    await runTurn({ brain, store }, { text: "1", context });
    await runTurn({ brain, store }, { text: "2", context });
    expect(await runTurn({ brain, store }, { text: "desfaz as duas", context })).toMatchObject({ say: "Desfiz 2 mudanças.", song: { bpm: 110, parts: [] }, canUndo: false, canRedo: true });
    const nothing = await runTurn({ brain, store }, { text: "desfaz", context });
    expect(nothing).toMatchObject({ say: "Não consegui: não há nada para desfazer.", canRedo: true });
    expect(brain.inputs).toHaveLength(4);
  });

  it("desfaz e muda no mesmo pedido, em uma versão", async () => {
    const store = await openStore();
    const brain = fakeBrain({ calls: [call("set_song", { bpm: 90 })] }, { calls: [call("history", { action: "undo" }), call("set_song", { bpm: 100 })] });
    await runTurn({ brain, store }, { text: "1", context });
    const r = await runTurn({ brain, store }, { text: "não, desfaz e põe 100", context });
    expect(r.song.bpm).toBe(100);
    expect(store.history.past).toHaveLength(1);
  });

  it("resume pedidos longos", async () => {
    const store = await openStore();
    const brain = fakeBrain({ calls: ["a", "b", "c", "d", "e"].map((name) => bass(name)) });
    expect((await runTurn({ brain, store }, { text: "x", context })).say).toMatch(/^Adicionei a .* Adicionei b .* E mais 3 mudanças\.$/);
  });
});

describe("falta cantar", () => {
  const drums = call("add_part", { name: "bateria", instrument: "drum_kit", events_from: "written", hits: [{ drum: "kick", startBeat: 0 }] });
  const quieter = call("mix_part", { part_id: "bateria", volume_change_db: -5 });
  const sungBass = call("add_part", { name: "baixo", instrument: "bass_electric", events_from: "captured" });
  const asks = call("ask_user", { question: "Aperte “Cantar” e mostre o baixo.", needs_capture: "melody" });
  const withDrums = async () => {
    const store = await openStore();
    await runCommand({ brain: fakeBrain(), store }, drums);
    return store;
  };
  const text = "abaixa a bateria e põe um baixo assim";

  it("só pergunta, e o reenvio com o canto faz tudo uma vez só", async () => {
    const store = await withDrums();
    const before = store.view();
    const brain = fakeBrain({ calls: [quieter, call("transport", { action: "play" }), call("ask_user", { question: "Mais alguma coisa?" }), asks], usage }, { calls: [quieter, sungBass] });
    const r = await runTurn({ brain, store }, { text, context });
    expect(r).toMatchObject({ ...before, needsCapture: "melody", question: "Aperte “Cantar” e mostre o baixo.", say: "Aperte “Cantar” e mostre o baixo.", usage });
    expect(r.actions).toEqual([{ ...asks, ok: true, message: "Aperte “Cantar” e mostre o baixo." }]);
    expect(r.transport).toBeUndefined();
    expect(store.view()).toEqual(before);

    const sent = await runTurn({ brain, store }, { text, context, capture: sung });
    expect(sent.song.parts).toMatchObject([{ id: "bateria", volumeDb: -11 }, { id: "baixo", source: "canto" }]);
    expect(store.history.past).toHaveLength(2);
  });

  it("não guarda nem o que deu certo antes da segunda tentativa", async () => {
    const store = await withDrums();
    const before = store.view();
    const r = await runTurn({ brain: fakeBrain({ calls: [quieter, bass("pad"), sungBass] }, { calls: [asks] }), store }, { text, context });
    expect(r).toMatchObject({ needsCapture: "melody", actions: [{ tool: "ask_user" }] });
    expect(store.view()).toEqual(before);
    expect(store.reservedIds.size).toBe(0);
  });

  it("vale também no modo sem chave", async () => {
    const store = await withDrums();
    const deps = { brain: new OfflineBrain(), store };
    expect(await runTurn(deps, { text, context })).toMatchObject({ needsCapture: "melody", song: { parts: [{ volumeDb: -6 }] } });
    expect((await runTurn(deps, { text, context, capture: sung })).song.parts).toMatchObject([{ volumeDb: -11 }, { source: "canto" }]);
  });

  it("uma pergunta que não pede canto não segura o resto do pedido", async () => {
    const store = await withDrums();
    const r = await runTurn({ brain: fakeBrain({ calls: [quieter, call("ask_user", { question: "Qual teclado?" })] }), store }, { text: "x", context });
    expect(r).toMatchObject({ question: "Qual teclado?", song: { parts: [{ volumeDb: -11 }] } });
  });
});

describe("segunda tentativa", () => {
  it("não repete o que já deu certo, mesmo com os argumentos em outra ordem ou com outras notas", async () => {
    const wrong = call("mix_part", { part_id: "o-baixo", volume_change_db: -3 });
    const quieter = call("mix_part", { part_id: "baixo", volume_change_db: -3 });
    const store = await openStore();
    const { name, instrument, events_from, notes } = bass().args as Record<string, unknown>;
    await runTurn({ brain: fakeBrain({ calls: [bass(), wrong] }, { calls: [call("add_part", { notes, events_from, instrument, name }), quieter] }), store }, { text: "x", context });
    expect(store.song.parts).toMatchObject([{ id: "baixo", volumeDb: -9 }]);

    await runTurn({ brain: fakeBrain({ calls: [quieter, wrong] }, { calls: [call("mix_part", { volume_change_db: -3, part_id: "baixo" })] }), store }, { text: "x", context });
    expect(store.song.parts).toMatchObject([{ id: "baixo", volumeDb: -12 }]);

    // Achando que criava outra parte, o modelo também previu o id dela.
    const other = call("add_part", { name: "Baixo", instrument: "bass_electric", events_from: "written", notes: [{ pitch: "E1", startBeat: 0, beats: 4 }] });
    const fresh = await openStore();
    const r = await runTurn({ brain: fakeBrain({ calls: [bass(), wrong] }, { calls: [other, call("mix_part", { part_id: "baixo-2", volume_change_db: -3 })] }), store: fresh }, { text: "x", context });
    expect(r.song.parts).toMatchObject([{ id: "baixo", volumeDb: -9, notes: [{ pitch: "A1" }] }]);
    expect(r.actions.every((a) => a.ok)).toBe(true);
  });

  it("manda só o que falhou, já com a parte nova na música, e guarda tudo em uma versão", async () => {
    const store = await openStore();
    const wrong = call("mix_part", { part_id: "o-baixo", volume_change_db: -3 });
    const fixed = call("mix_part", { part_id: "baixo", volume_change_db: -3 });
    const brain = fakeBrain({ calls: [bass(), wrong], usage }, { calls: [bass(), fixed], usage });
    const r = await runTurn({ brain, store }, { text: "um baixo baixinho", context });
    expect(brain.inputs[1]!.retry).toEqual({ calls: [wrong], errors: ['não achei a parte "o-baixo"'] });
    expect(brain.inputs[1]!.song.parts.map((p) => p.id)).toEqual(["baixo"]);
    // O modelo repetiu o que já tinha dado certo; a parte não pode entrar duas vezes.
    expect(r.song.parts).toHaveLength(1);
    expect(r.song.parts[0]).toMatchObject({ id: "baixo", volumeDb: -9 });
    expect(r.actions.map((a) => a.ok)).toEqual([true, true]);
    expect(r.usage).toEqual({ inputTokens: 200, outputTokens: 20, usd: 0.002 });
    expect(store.history.past).toHaveLength(1);
  });

  it("mantém o que deu certo se a segunda também falhar", async () => {
    const store = await openStore();
    const wrong = call("mix_part", { part_id: "nada", volume_change_db: -3 });
    const r = await runTurn({ brain: fakeBrain({ calls: [bass(), wrong] }, { calls: [wrong] }), store }, { text: "x", context });
    expect(r.song.parts).toHaveLength(1);
    expect(r.say).toBe('Adicionei baixo (baixo elétrico) com 1 nota. Uma parte não deu certo: não achei a parte "nada".');
  });

  it("não muda nada se tudo falhar, e tenta no máximo duas vezes", async () => {
    const store = await openStore();
    const before = store.song;
    const brain = fakeBrain({ calls: [call("set_song", { bpm: 900 })] }, { calls: [call("apagar_tudo", {})] });
    const r = await runTurn({ brain, store }, { text: "x", context });
    expect(store.song).toBe(before);
    expect(r).toMatchObject({ canUndo: false, say: "Não consegui: essa função ainda não existe aqui." });
    expect(brain.inputs[1]!.retry!.errors[0]).toMatch(/^bpm:/);
    expect(brain.inputs).toHaveLength(2);
  });

  it("explica em português um valor fora do limite", async () => {
    const store = await openStore();
    const r = await runTurn({ brain: fakeBrain({ calls: [call("set_song", { bpm: 900 })], text: "Pronto, 900 BPM!" }, {}), store }, { text: "x", context });
    expect(r.say).toBe("Não consegui: o andamento precisa ficar entre 50 e 220 BPM.");
  });

  it("vira pergunta quando o modelo desiste, e aceita a primeira parte se a segunda chamada cair", async () => {
    const store = await openStore();
    const captured = call("add_part", { name: "baixo", instrument: "bass_electric", events_from: "captured" });
    const asks = fakeBrain({ calls: [captured] }, { calls: [call("ask_user", { question: "Pode cantar?", needs_capture: "melody" })] });
    expect(await runTurn({ brain: asks, store }, { text: "assim", context })).toMatchObject({ needsCapture: "melody", say: "Pode cantar?", song: { parts: [] } });

    const logs: string[] = [];
    const drops = fakeBrain({ calls: [bass(), captured] }, () => { throw new BrainError("Demorou", 504); });
    const r = await runTurn({ brain: drops, store, log: (m) => logs.push(m) }, { text: "x", context });
    expect(r.song.parts).toHaveLength(1);
    expect(logs).toHaveLength(1);
  });

  it("deixa o erro da primeira tentativa subir sem mexer na música", async () => {
    const store = await openStore();
    const brain = fakeBrain(() => { throw new BrainError("Demorou", 504); });
    await expect(runTurn({ brain, store }, { text: "x", context })).rejects.toThrow("Demorou");
    expect(store.view()).toMatchObject({ song: { parts: [] }, canUndo: false });
    expect(store.reservedIds.size).toBe(0);
  });
});

describe("pedidos ao mesmo tempo", () => {
  it("aplica cada um sobre a música atual, sem perder o outro", async () => {
    const store = await openStore();
    const gates: (() => void)[] = [];
    const slow = (input: BrainInput) => new Promise<{ calls: ReturnType<typeof bass>[] }>((done) => { gates.push(() => done({ calls: [bass(input.text!)] })); });
    const brain = fakeBrain(slow, slow, slow);
    const turns = ["um", "dois", "um"].map((text) => runTurn({ brain, store }, { text, context }));
    await runCommand({ brain, store }, call("set_song", { bpm: 140 }));
    for (const open of gates.reverse()) open();
    await Promise.all(turns);
    expect(store.song.bpm).toBe(140);
    expect(store.song.parts.map((p) => p.id).sort()).toEqual(["dois", "um", "um-2"]);
    expect(store.history.past).toHaveLength(4);
    expect(store.reservedIds.size).toBe(0);
  });

  it("mantém o id prometido à segunda tentativa mesmo com outra parte de mesmo nome no meio", async () => {
    const store = await openStore();
    let release = () => {};
    const brain = fakeBrain(
      { calls: [bass(), call("mix_part", { part_id: "x", muted: true })] },
      () => new Promise((done) => { release = () => done({ calls: [call("mix_part", { part_id: "baixo", muted: true })] }); }),
      { calls: [bass()] },
    );
    const first = runTurn({ brain, store }, { text: "a", context });
    await new Promise((r) => setImmediate(r));
    await runTurn({ brain, store }, { text: "b", context });
    release();
    await first;
    expect(store.song.parts.map((p) => [p.id, p.muted])).toEqual([["baixo-2", false], ["baixo", true]]);
  });
});

describe("partes de mesmo nome", () => {
  it("cada pedido simultâneo mexe na parte que ele mesmo criou", async () => {
    const store = await openStore();
    const gates: (() => void)[] = [];
    const slow = (calls: ReturnType<typeof bass>[]) => () => new Promise<{ calls: ReturnType<typeof bass>[] }>((done) => { gates.push(() => done({ calls })); });
    const brain = fakeBrain(slow([bass()]), slow([bass(), call("mix_part", { part_id: "baixo", volume_change_db: -8 })]));
    const turns = ["a", "b"].map((text) => runTurn({ brain, store }, { text, context }));
    for (const open of gates) open();
    const [, second] = await Promise.all(turns);
    expect(store.song.parts.map((p) => [p.id, p.volumeDb])).toEqual([["baixo", -6], ["baixo-2", -14]]);
    expect(second!.actions[1]).toMatchObject({ ok: true, args: { part_id: "baixo-2" } });
  });

  it("uma parte que já existia continua sendo ela", async () => {
    const store = await openStore();
    await runCommand({ brain: fakeBrain(), store }, bass());
    const brain = fakeBrain({ calls: [bass(), call("mix_part", { part_id: "baixo", muted: true }), call("mix_part", { part_id: "baixo-2", solo: true })] });
    await runTurn({ brain, store }, { text: "x", context });
    expect(store.song.parts).toMatchObject([{ id: "baixo", muted: true, solo: false }, { id: "baixo-2", muted: false, solo: true }]);
  });
});

describe("a pessoa desiste do pedido", () => {
  it("não muda a música nem insiste, mesmo que a IA responda", async () => {
    const store = await openStore();
    const before = store.song;
    const wrong = call("mix_part", { part_id: "x", muted: true });
    const logs: string[] = [];
    for (const abortAt of [1, 2]) {
      const page = new AbortController();
      const reply = (at: number) => () => { if (at === abortAt) page.abort(); return { calls: [bass(), wrong] }; };
      const brain = fakeBrain(reply(1), reply(2));
      await expect(runTurn({ brain, store, log: (m) => logs.push(m) }, { text: "x", context }, page.signal)).rejects.toThrow(CancelledError);
      expect(brain.inputs).toHaveLength(abortAt);
      expect(brain.inputs[0]).toMatchObject({ signal: page.signal });
    }
    expect(store.song).toBe(before);
    expect(store.reservedIds.size).toBe(0);
    expect(logs).toEqual([]);
  });

  it("nem chama a IA se a página já tinha ido embora", async () => {
    const brain = fakeBrain();
    await expect(runTurn({ brain, store: await openStore() }, { text: "x", context }, AbortSignal.abort())).rejects.toThrow(CancelledError);
    expect(brain.inputs).toHaveLength(0);
  });
});

describe("disco com problema", () => {
  it("marca a resposta quando a mudança ficou só na memória", async () => {
    const dir = await temporaryDir();
    const store = await SongStore.open({ dir, log: () => {} });
    const fixDisk = await breakDisk(dir);
    const brain = fakeBrain({ calls: [bass()] }, { calls: [call("transport", { action: "play" })] });
    const r = await runTurn({ brain, store }, { text: "x", context });
    expect(r).toMatchObject({ unsaved: true, song: { parts: [{ id: "baixo" }] }, say: expect.stringMatching(/^Adicionei baixo/) });
    expect(await runTurn({ brain, store }, { text: "toca", context })).toMatchObject({ unsaved: true, say: "Tocando." });
    expect(await runCommand({ brain, store }, call("set_song", { bpm: 90 }))).toMatchObject({ unsaved: true });
    await fixDisk();
    const saved = await runCommand({ brain, store }, call("set_song", { bpm: 91 }));
    expect(saved).not.toHaveProperty("unsaved");
    expect(saved.say).toBe("Mudei: andamento em 91 BPM.");
  });
});

describe("comando de botão", () => {
  it("recusa com erro e deixa a música igual", async () => {
    const store = await openStore();
    const brain = fakeBrain();
    const before = store.song;
    await expect(runCommand({ brain, store }, call("set_song", { bpm: 1 }))).rejects.toMatchObject({ status: 400 });
    await expect(runCommand({ brain, store }, call("remove_part", { part_id: "x" }))).rejects.toMatchObject({ status: 422, message: 'Não achei a parte "x".' });
    await expect(runCommand({ brain, store }, call("history", { action: "undo" }))).rejects.toMatchObject({ status: 422, message: "Não há nada para desfazer." });
    expect(store.song).toBe(before);
    expect(brain.inputs).toHaveLength(0);
  });
});
