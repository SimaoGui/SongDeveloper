import { emptySong, type Song } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { loopContent, sameTurn, Timeline, type ScheduledEvent } from "../src/audio/timeline.ts";
import { hit, note, part, threeParts } from "./songs.ts";

/** Avança como o motor faz: passos irregulares e horizonte de 150 ms. */
function run(timeline: Timeline, from: number, to: number, onStep?: (now: number) => void): ScheduledEvent[] {
  const events: ScheduledEvent[] = [];
  let seed = 7;
  for (let now = from; now < to;) {
    onStep?.(now);
    events.push(...timeline.advance(now + 0.15, now - 0.06).events);
    seed = (seed * 16807) % 2147483647;
    now += 0.02 + (seed / 2147483647) * 0.04;
  }
  return events;
}

describe("loop", () => {
  it("por 10 minutos, não perde, não repete e não atrasa nenhuma nota", () => {
    const song = threeParts();
    const start = 3.217;
    const timeline = new Timeline({ time: start, beat: 0, bpm: song.bpm }, loopContent(song));
    const events = run(timeline, start, start + 600);
    const beatSeconds = 60 / song.bpm;
    const seen = new Map<string, number>();
    for (const e of events) {
      const pass = Math.round((e.time - start - e.startBeat * beatSeconds) / (16 * beatSeconds));
      const expected = start + (pass * 16 + e.startBeat) * beatSeconds;
      expect(Math.abs(e.time - expected)).toBeLessThan(1e-7);
      const id = `${e.partId}/${pass}/${e.startBeat}`;
      expect(seen.has(id)).toBe(false);
      seen.set(id, e.time);
    }
    const passes = Math.floor(600 / (16 * beatSeconds));
    for (let pass = 0; pass < passes; pass++) {
      for (const [partId, lane] of loopContent(song).lanes) for (const e of lane) expect(seen.has(`${partId}/${pass}/${e.startBeat}`)).toBe(true);
    }
    // No fim, as três partes ainda começam a volta no mesmo instante.
    const last = passes - 1;
    expect(seen.get(`teclado/${last}/0`)).toBe(seen.get(`baixo/${last}/0`));
    expect(seen.get(`baixo/${last}/0`)).toBe(seen.get(`bateria/${last}/0`));
  });

  it("muda o andamento sem pular nem repetir, e mantém a posição musical", () => {
    const song = threeParts();
    const timeline = new Timeline({ time: 0, beat: 0, bpm: 100 }, loopContent(song));
    const bpms = [140, 71.5, 220, 50, 113];
    let next = 4;
    const jumps: number[] = [];
    const events = run(timeline, 0, 60, (now) => {
      if (now < next || bpms.length === 0) return;
      const before = timeline.absoluteBeatAt(now);
      timeline.setBpm(bpms.shift()!);
      jumps.push(Math.abs(timeline.absoluteBeatAt(now) - before));
      next += 9;
    });
    expect(jumps).toHaveLength(5);
    expect(Math.max(...jumps)).toBeLessThan(1e-9);
    const kicks = events.filter((e) => e.partId === "bateria");
    kicks.forEach((e, i) => expect(e.startBeat).toBe(i % 16));
    for (let i = 1; i < kicks.length; i++) expect(kicks[i]!.time).toBeGreaterThan(kicks[i - 1]!.time);
  });

  it("quem começa no meio de uma nota ouve o resto dela, uma vez só", () => {
    const song = { ...threeParts(), parts: [part("synth_pad", { id: "pad", notes: [note("C4", 0, 4), note("E4", 4, 4), note("G4", 4.5, 0.6)] }), part("drum_kit", { id: "bateria", hits: [hit("kick", 4.9)] })] };
    const events = run(new Timeline({ time: 10, beat: 5, bpm: 120 }, loopContent(song)), 10, 19);
    // A de 4 tempos ainda tem 3; a outra está no fim, e a batida já passou.
    expect(events.slice(0, 1).map((e) => [e.time, e.midi, e.beats, e.seconds])).toEqual([[10, 64, 3, 1.5]]);
    expect(events.slice(1).map((e) => e.time - 10)).toEqual([5.5, 7.5, 7.75, 7.95].map((t) => expect.closeTo(t, 6)));
    // Começando do início, nada muda.
    expect(run(new Timeline({ time: 0, beat: 0, bpm: 120 }, loopContent(song)), 0, 1).map((e) => e.midi)).toEqual([60]);
  });

  it("troca as notas só no começo da próxima volta", () => {
    const song = threeParts();
    const timeline = new Timeline({ time: 0, beat: 0, bpm: 120 }, loopContent(song));
    let queued = false;
    const events = run(timeline, 0, 17, (now) => {
      if (queued || now < 3) return;
      queued = true;
      timeline.queue(loopContent({ ...song, parts: [part("piano", { id: "novo", notes: [note("C4", 0), note("D4", 2)] })] }));
    });
    expect(events.filter((e) => e.partId === "novo").map((e) => [e.time, e.midi])).toEqual([[8, 60], [9, 62], [16, 60], [17, 62]]);
    expect(events.filter((e) => e.partId !== "novo").every((e) => e.time < 8)).toBe(true);
    expect(events.filter((e) => e.partId === "bateria")).toHaveLength(16);
  });

  it("aumenta o loop na virada e apaga uma parte na hora", () => {
    const song = threeParts();
    const timeline = new Timeline({ time: 0, beat: 0, bpm: 120 }, loopContent({ ...song, loopBars: 1 }));
    let step = 0;
    const events = run(timeline, 0, 20, (now) => {
      if (step === 0 && now > 1) { step = 1; timeline.queue(loopContent(song)); }
      if (step === 1 && now > 10.2) { step = 2; timeline.drop(["bateria"]); }
    });
    expect(events.filter((e) => e.partId === "teclado" && e.startBeat === 0).map((e) => e.time)).toEqual([0, 2, 10, 18]);
    expect(events.filter((e) => e.partId === "bateria").at(-1)!.time).toBeLessThan(10.5);
    expect(timeline.positionAt(19)).toMatchObject({ beat: 2, loopBeats: 16, pass: 3 });
  });

  it("ao encurtar o loop, vira no próximo múltiplo do tamanho novo, sem notas do trecho que saiu", () => {
    const song = threeParts();
    const timeline = new Timeline({ time: 0, beat: 0, bpm: 120 }, loopContent(song));
    let queued = false;
    const events = run(timeline, 0, 8, (now) => {
      if (queued || now < 1) return;
      queued = true;
      timeline.queue(loopContent({ ...song, loopBars: 1 }));
    });
    const kicks = events.filter((e) => e.partId === "bateria" && e.startBeat === 0).map((e) => e.time);
    expect(kicks).toEqual([0, 2, 4, 6, 8]);
    expect(events.every((e) => e.startBeat < 4)).toBe(true);
  });

  it("troca as notas de uma parte no meio da volta, só para o que ainda não tocou", () => {
    const song = threeParts();
    const timeline = new Timeline({ time: 0, beat: 0, bpm: 120 }, loopContent(song));
    let swapped = false;
    const events = run(timeline, 0, 7, (now) => {
      if (swapped || now < 3) return;
      swapped = true;
      const only = loopContent({ ...song, parts: [part("bass_synth", { id: "baixo", notes: [note("C2", 0), note("D2", 10)] })] });
      timeline.setLane("baixo", only.lanes.get("baixo")!);
    });
    expect(events.filter((e) => e.partId === "baixo").map((e) => [e.time, e.midi])).toEqual([[0, 33], [5, 38]]);
    expect(events.filter((e) => e.partId === "bateria")).toHaveLength(15);
  });

  it("conta a entrada antes do tempo 0, sem tocar a música", () => {
    const timeline = new Timeline({ time: 1, beat: -4, bpm: 60 }, loopContent(threeParts()));
    const { events, clicks } = timeline.advance(6.01);
    expect(clicks.map((c) => [c.time, c.accent, c.countIn])).toEqual([[1, true, true], [2, false, true], [3, false, true], [4, false, true], [5, true, false], [6, false, false]]);
    expect(Math.min(...events.map((e) => e.time))).toBe(5);
    expect(timeline.positionAt(3).beat).toBe(-2);
    expect(timeline.timeOf(0)).toBe(5);
  });

  it("sabe onde o loop estava muito tempo atrás", () => {
    const timeline = new Timeline({ time: 0, beat: 0, bpm: 120 }, { ...loopContent({ ...emptySong(), loopBars: 1 }), lanes: new Map() });
    for (let now = 0; now < 90; now += 0.05) timeline.advance(now);
    expect(timeline.positionAt(1.25)).toMatchObject({ beat: 2.5, loopBeats: 4, pass: 0 });
    expect(timeline.positionAt(20.5)).toMatchObject({ beat: 1, loopBeats: 4, pass: 10 });
  });
  it("depois de uma travada, volta na posição certa sem tocar tudo de uma vez", () => {
    const timeline = new Timeline({ time: 0, beat: 0, bpm: 120 }, loopContent(threeParts()));
    timeline.advance(0.15);
    const { events } = timeline.advance(30.15, 30 - 0.06);
    expect(events.length).toBeLessThanOrEqual(3);
    expect(events.every((e) => e.time >= 29.94)).toBe(true);
    expect(timeline.positionAt(30).beat).toBeCloseTo(60 % 16, 9);
  });
});

describe("seções", () => {
  /** 120 BPM: uma batida por meio segundo, e cada compasso dura dois segundos. */
  const base: Song = {
    ...emptySong(), bpm: 120, loopBars: 2, parts: [
      part("piano", { id: "piano", notes: [note("C4", 0, 1), note("E4", 4, 2), note("G4", 6, 2)] }),
      part("voices", { id: "coral", notes: [note("A3", 0, 8)] }),
    ],
    sections: [{ id: "verso", name: "Verso", bars: 3, silent: ["coral"] }, { id: "refrao", name: "Refrão", bars: 2, silent: [] }],
  };
  const starts = (events: readonly ScheduledEvent[], id: string) => events.filter((e) => e.partId === id).map((e) => [e.time, e.midi]);

  it("cada parte toca só nas seções dela, e a música recomeça depois da última", () => {
    const events = run(new Timeline({ time: 0, beat: 0, bpm: 120 }, loopContent(base)), 0, 19.8);
    // Verso: compassos 1 a 3 (0 a 6 s). Refrão: 4 e 5 (6 a 10 s). Depois, tudo de novo.
    expect(starts(events, "piano")).toEqual([0, 10].flatMap((from) => [[0, 60], [2, 64], [3, 67], [4, 60], [6, 60], [8, 64], [9, 67]].map(([at, midi]) => [from + at!, midi])));
    expect(starts(events, "coral")).toEqual([[6, 57], [16, 57]]);
  });
  it("sabe em que seção e em que volta está", () => {
    const timeline = new Timeline({ time: 0, beat: 0, bpm: 120 }, loopContent(base));
    for (let now = 0; now < 12; now += 0.05) timeline.advance(now);
    expect(timeline.positionAt(5)).toMatchObject({ beat: 2, loopBeats: 4, turn: { section: "verso", nth: 1, start: 8 } });
    expect(timeline.positionAt(7)).toMatchObject({ beat: 2, turn: { section: "refrao", nth: 0, start: 12 } });
    expect(timeline.positionAt(11)).toMatchObject({ beat: 2, turn: { section: "verso", nth: 0, start: 0 } });
    // Um pouco além do que já foi agendado.
    expect(timeline.positionAt(17)).toMatchObject({ beat: 2, turn: { section: "refrao" } });
  });
  it("uma nota que passaria do fim da seção acaba com ela", () => {
    const song = { ...base, sections: [{ id: "a", name: "A", bars: 1, silent: [] }, { id: "b", name: "B", bars: 1, silent: ["coral"] }] };
    const events = run(new Timeline({ time: 0, beat: 0, bpm: 120 }, loopContent(song)), 0, 3.8);
    expect(events.filter((e) => e.partId === "coral").map((e) => [e.time, e.seconds])).toEqual([[0, 2]]);
  });
  it("começa em qualquer volta, no meio de uma nota se for o caso", () => {
    const content = loopContent(base), chorus = content.turns.find((t) => t.section === "refrao");
    const events = run(new Timeline({ time: 0, beat: 2, bpm: 120 }, content, chorus), 0, 2.5);
    expect(starts(events, "coral")).toEqual([[0, 57]]);
    expect(starts(events, "piano")).toEqual([[1, 64], [2, 67]]);
  });

  it("repete uma seção só, e o ensaio completa o loop dela", () => {
    const chorus = run(new Timeline({ time: 0, beat: 0, bpm: 120 }, loopContent(base, { section: "refrao" })), 0, 11.8);
    expect(starts(chorus, "coral").map(([time]) => time)).toEqual([0, 4, 8]);
    expect(loopContent(base, { section: "verso" }).turns.map((t) => t.beats)).toEqual([8, 4]);
    expect(loopContent(base, { section: "verso", whole: true }).turns).toMatchObject([{ beats: 8, section: "verso", silent: ["coral"] }]);
    expect(loopContent(base, { section: "sumiu" }).turns).toHaveLength(3);
  });
  it("quem entra ou sai da seção que está tocando muda já; o resto espera a volta", () => {
    const timeline = new Timeline({ time: 0, beat: 0, bpm: 120 }, loopContent(base));
    let changed = false;
    const events = run(timeline, 0, 9.8, (now) => {
      if (changed || now < 1) return;
      changed = true;
      timeline.queue(loopContent({ ...base, sections: [{ ...base.sections![0]!, silent: ["piano", "coral"] }, base.sections![1]!] }));
    });
    expect(starts(events, "piano")).toEqual([[0, 60], [6, 60], [8, 64], [9, 67]]);
  });
  it("segue da mesma seção quando a música muda em volta dela", () => {
    const [verse, chorus] = base.sections!, bridge = { id: "ponte", name: "Ponte", bars: 2, silent: ["piano", "coral"] };
    const at = (change: Song["sections"]) => {
      const timeline = new Timeline({ time: 0, beat: 0, bpm: 120 }, loopContent(base));
      let done = false;
      run(timeline, 0, 12, (now) => { if (!done && now > 7) { done = true; timeline.queue(loopContent({ ...base, sections: change })); } });
      return timeline.positionAt(11).turn.section;
    };
    expect(at([bridge, verse!, chorus!]), "entrou uma antes").toBe("ponte");
    expect(at([verse!, chorus!, bridge]), "entrou uma depois").toBe("ponte");
    expect(at([verse!, bridge]), "a que tocava saiu").toBe("ponte");
    expect(at(undefined), "a música voltou a ser um loop").toBeNull();
  });
  it("acha a volta certa depois de uma mudança", () => {
    const { turns } = loopContent(base);
    expect(sameTurn(turns, { section: "verso", nth: 1, start: 8 })).toEqual({ index: 1, exact: true });
    expect(sameTurn(turns, { section: "verso", nth: 5, start: 40 })).toEqual({ index: 1, exact: false });
    expect(sameTurn(turns, { section: "sumiu", nth: 0, start: 13 })).toEqual({ index: 2, exact: false });
    expect(sameTurn(turns, { section: null, nth: 0, start: 0 })).toEqual({ index: 0, exact: false });
  });
});
