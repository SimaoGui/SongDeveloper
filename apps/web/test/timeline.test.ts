import { describe, expect, it } from "vitest";
import { loopContent, Timeline, type ScheduledEvent } from "../src/audio/timeline.ts";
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
    expect(timeline.positionAt(19)).toEqual({ beat: 2, loopBeats: 16, pass: 3 });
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
    const timeline = new Timeline({ time: 0, beat: 0, bpm: 120 }, { beats: 4, lanes: new Map() });
    for (let now = 0; now < 90; now += 0.05) timeline.advance(now);
    expect(timeline.positionAt(1.25)).toEqual({ beat: 2.5, loopBeats: 4, pass: 0 });
    expect(timeline.positionAt(20.5)).toEqual({ beat: 1, loopBeats: 4, pass: 10 });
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
