import { beatsToSeconds, pitchToMidi, type DrumId } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { CAPTURES, SONGS, captureFor } from "../src/fixtures.ts";
import { samplesOf } from "../src/recordings.ts";
import { confusionMatrix, judge, matchesArgs, percentile, scoreHits, scoreNotes, scoreRequest, type BeatSample, type HeardHit, type HeardNote, type MelodySample, type RequestSample } from "../src/score.ts";

const melody: MelodySample = {
  id: "melodia-teste", kind: "melodia", title: "teste", bpm: 60,
  notes: ["A3", "C4", "E4", "D4", "C4"].map((pitch, startBeat) => ({ pitch, startBeat, beats: 1 })),
};
const perfect: HeardNote[] = [57, 60, 64, 62, 60].map((midi, i) => ({ midi, startSec: i }));

describe("melodias", () => {
  it("dá 100% para um canto perfeito", () => {
    expect(scoreNotes(melody, perfect)).toMatchObject({ correct: 5, wrong: 0, missing: 0, extra: 0, accuracy: 1, fMeasure: 1, pitchOnly: 1, transposition: 0, offsetSec: 0, timingMs: 0 });
  });
  it("aceita uma oitava abaixo e um começo atrasado, e informa os dois", () => {
    const s = scoreNotes(melody, perfect.map((n) => ({ midi: n.midi - 12, startSec: n.startSec + 0.8 })));
    expect(s.accuracy).toBe(1);
    expect(s.transposition).toBeCloseTo(-12);
    expect(s.offsetSec).toBeCloseTo(0.8);
  });
  it("aceita uma afinação própria entre duas teclas", () => {
    const s = scoreNotes(melody, perfect.map((n) => ({ ...n, midi: n.midi + 4.45 })));
    expect(s.correct).toBe(5);
    expect(s.transposition).toBeCloseTo(4.45);
  });
  it("não aceita transposições diferentes na mesma melodia", () => {
    const s = scoreNotes(melody, perfect.map((n, i) => ({ ...n, midi: n.midi + (i < 3 ? 0 : 2) })));
    expect(s).toMatchObject({ correct: 3, wrong: 2, missing: 0, extra: 0, accuracy: 0.6 });
    expect(s.transposition).toBeCloseTo(0);
  });
  it("conta uma nota errada uma vez só", () => {
    const s = scoreNotes(melody, perfect.map((n, i) => (i === 2 ? { ...n, midi: 65 } : n)));
    expect(s).toMatchObject({ correct: 4, wrong: 1, missing: 0, extra: 0, accuracy: 0.8 });
    expect(s.pairs.find((p) => !p.correct)!.cents).toBeCloseTo(100);
  });
  it("desconta notas que faltam", () => {
    expect(scoreNotes(melody, perfect.filter((_, i) => i !== 1))).toMatchObject({ correct: 4, missing: 1, extra: 0, accuracy: 0.8 });
  });
  it("desconta notas inventadas, mais do que a medida F", () => {
    const s = scoreNotes(melody, [...perfect, { midi: 50, startSec: 2.5 }]);
    expect(s).toMatchObject({ correct: 5, missing: 0, extra: 1 });
    expect(s.accuracy).toBeCloseTo(5 / 6);
    expect(s.fMeasure).toBeCloseTo(10 / 11);
  });
  it("trata uma nota partida em duas como uma a mais", () => {
    expect(scoreNotes(melody, [...perfect, { midi: 64, startSec: 2.4 }])).toMatchObject({ correct: 5, extra: 1 });
  });
  it("respeita os limites de 50 cents e 150 ms", () => {
    const shift = (midi: number, sec: number) => scoreNotes(melody, perfect.map((n, i) => (i === 3 ? { midi: n.midi + midi, startSec: n.startSec + sec } : n))).correct;
    expect(shift(0.49, 0)).toBe(5);
    expect(shift(0.51, 0)).toBe(4);
    expect(shift(0, 0.149)).toBe(5);
    expect(shift(0, 0.151)).toBe(4);
  });
  it("separa erro de ritmo de erro de altura", () => {
    const s = scoreNotes(melody, perfect.map((n) => ({ ...n, startSec: n.startSec * 1.3 })));
    expect(s.accuracy).toBeLessThan(0.7);
    expect(s.pitchOnly).toBe(1);
  });
  it("aguenta o silêncio e uma só nota", () => {
    expect(scoreNotes(melody, [])).toMatchObject({ correct: 0, missing: 5, extra: 0, accuracy: 0, fMeasure: 0, transposition: null, offsetSec: null, timingMs: null });
    expect(scoreNotes(melody, [{ midi: 70, startSec: 3 }])).toMatchObject({ correct: 1, missing: 4, accuracy: 0.2 });
  });
  const drifting = (m: MelodySample, semitones: number): HeardNote[] =>
    m.notes.map((n, i) => ({ midi: pitchToMidi(n.pitch)! - 7 + (semitones * i) / (m.notes.length - 1), startSec: beatsToSeconds(n.startBeat, m.bpm) }));
  it.each([1.2, -1.2, 0.6])("quem desliza %s semitom ao longo da melodia não derruba um detector certo", (semitones) => {
    for (const m of samplesOf("melodia")) {
      const s = scoreNotes(m, drifting(m, semitones));
      expect(s.accuracy, m.id).toBe(1);
      expect(s.drift, m.id).toBeCloseTo(semitones);
      expect(s.transposition, m.id).toBeCloseTo(-7 + semitones / 2);
    }
  });
  it("o deslize não perdoa notas erradas, nem na ponta da melodia", () => {
    for (const m of samplesOf("melodia")) {
      const last = m.notes.length - 1;
      const off = (wrong: (i: number) => number, semitones = 0) => scoreNotes(m, drifting(m, semitones).map((n, i) => ({ ...n, midi: n.midi + wrong(i) })));
      for (const semitones of [0, 1.2]) {
        expect(off((i) => (i === last ? 1 : 0), semitones), m.id).toMatchObject({ correct: last, wrong: 1 });
        expect(off((i) => (i === 0 ? -1 : 0), semitones), m.id).toMatchObject({ correct: last, wrong: 1 });
        const wrong = m.notes.filter((_, i) => i % 4 === 2).length;
        expect(off((i) => (i % 4 === 2 ? 1 : 0), semitones), m.id).toMatchObject({ correct: m.notes.length - wrong, wrong });
      }
      // Um detector que ouve sempre a mesma altura, ou que erra cada vez mais, continua reprovado.
      expect(scoreNotes(m, drifting(m, 0).map((n) => ({ ...n, midi: 60 }))).accuracy, m.id).toBeLessThan(0.7);
      expect(scoreNotes(m, drifting(m, 6)).accuracy, m.id).toBeLessThan(0.7);
    }
  });
  it("informa a mediana do erro de duração, sem mudar o acerto", () => {
    const s = scoreNotes(melody, perfect.map((n, i) => ({ ...n, durationSec: [0.9, 0.8, 1.1, 0.4, 1][i]! })));
    expect(s.accuracy).toBe(1);
    expect(s.lengthMs).toBeCloseTo(100);
    expect(scoreNotes(melody, perfect).lengthMs).toBeNull();
  });
  it("não depende da ordem em que o detector devolve", () => {
    expect(scoreNotes(melody, [...perfect].reverse()).accuracy).toBe(1);
  });
  it("não dá nota boa para notas ao acaso", () => {
    for (const m of samplesOf("melodia")) {
      const noise = m.notes.map((_, i) => ({ midi: 48 + ((i * 7919) % 25) + 0.37 * (i % 3), startSec: i * 0.41 }));
      expect(scoreNotes(m, noise).accuracy, m.id).toBeLessThan(0.6);
    }
  });
});

const hits = (drums: string, step = 0.5): HeardHit[] =>
  [...drums].flatMap((c, i) => (c === "-" ? [] : [{ drum: ({ k: "kick", s: "snare", h: "hihat_closed", o: "hihat_open" } as Record<string, DrumId>)[c]!, startSec: i * step }]));
const beat: BeatSample = { id: "batida-teste", kind: "batida", title: "teste", syllables: "", bpm: 60, hits: hits("khshkhso").map((h) => ({ drum: h.drum, startBeat: h.startSec })) };

describe("batidas", () => {
  it("dá 100% para a batida perfeita com atraso", () => {
    const s = scoreHits(beat, hits("khshkhso").map((h) => ({ ...h, startSec: h.startSec + 0.42 })));
    expect(s).toMatchObject({ correct: 8, accuracy: 1, classAccuracy: 1, fMeasure: 1 });
    expect(s.offsetSec).toBeCloseTo(0.42);
  });
  it("separa som trocado de batida que faltou", () => {
    const s = scoreHits(beat, hits("khhh-hso"));
    expect(s).toMatchObject({ correct: 6, wrong: 1, missing: 1, extra: 0, accuracy: 0.75 });
    expect(s.classAccuracy).toBeCloseTo(6 / 7);
  });
  it("usa os sons para desempatar o atraso quando falta a primeira batida", () => {
    const s = scoreHits(beat, hits("-hshkhso"));
    expect(s).toMatchObject({ correct: 7, wrong: 0, missing: 1 });
    expect(s.offsetSec).toBeCloseTo(0);
  });
  it("respeita o limite de 90 ms", () => {
    const late = (sec: number) => scoreHits(beat, hits("khshkhso").map((h, i) => (i === 4 ? { ...h, startSec: h.startSec + sec } : h)));
    expect(late(0.089)).toMatchObject({ correct: 8 });
    expect(late(0.091)).toMatchObject({ correct: 7, missing: 1, extra: 1 });
  });
  it("aguenta o silêncio", () => {
    expect(scoreHits(beat, [])).toMatchObject({ correct: 0, missing: 8, accuracy: 0, classAccuracy: null, offsetSec: null });
  });
  it("monta a matriz de confusão com o que faltou e o que sobrou", () => {
    const heard = [...hits("khhh-hso"), { drum: "kick" as const, startSec: 1.75 }];
    const matrix = confusionMatrix([{ sample: beat, heard, score: scoreHits(beat, heard) }]);
    expect(matrix.get("snare")!.get("hihat_closed")).toBe(1);
    expect(matrix.get("snare")!.get("snare")).toBe(1);
    expect(matrix.get("kick")!.get("não ouviu")).toBe(1);
    expect(matrix.get("a mais")!.get("kick")).toBe(1);
  });
});

const ask = (accept: RequestSample["accept"], options: Partial<RequestSample> = {}): RequestSample => ({ id: "pedido-teste", kind: "pedido", phrase: "teste", fixture: "tres_partes", accept, ...options });
const three = SONGS.tres_partes;

describe("pedidos", () => {
  const tempoAndKey = ask([{ tool: "set_song", args: { bpm: 90, key: { tonic: "C", mode: "major" } } }]);
  const quieter = ask([{ tool: "mix_part", args: { part_id: "bateria", volume_change_db: -3, "volume_change_db~": [-12, -1] } }]);
  const octave = ask([{ tool: "edit_notes", args: { part_id: "teclado-base", operation: "transpose", semitones: 12 } }]);
  const pad = ask([{ tool: "add_part", args: { name: "x", instrument: "synth_pad", events_from: "written", notes: [{ pitch: "A3", startBeat: 0, beats: 4 }] } }]);
  const newPad = { tool: "add_part", args: { name: "Pad Suave", instrument: "synth_pad", events_from: "written", notes: [{ pitch: "C4", startBeat: 0, beats: 16 }], pattern: "block_chords" } };

  it("compara só os campos pedidos", () => {
    expect(matchesArgs({ a: 1, k: { b: "x" } }, { a: 1.001, k: { b: "x", c: 2 }, z: 0 })).toBe(true);
    expect(matchesArgs({ k: { b: "x" } }, { k: { b: "y" } })).toBe(false);
    expect(matchesArgs({ list: [1, 2] }, { list: [1] })).toBe(false);
    expect(matchesArgs({ a: 1 }, {})).toBe(false);
    expect(matchesArgs({ "a~": [1, 3] }, { a: 2.5 })).toBe(true);
    expect(matchesArgs({ "a~": [1, 3] }, { a: 3.5 })).toBe(false);
    expect(matchesArgs({ "a~": [1, 3] }, {})).toBe(false);
  });
  it("aceita as mudanças juntas ou em duas chamadas", () => {
    const key = { tonic: "C", mode: "major" };
    expect(scoreRequest(tempoAndKey, [{ tool: "set_song", args: { bpm: 90, key } }], three).ok).toBe(true);
    expect(scoreRequest(tempoAndKey, [{ tool: "set_song", args: { bpm: 90 } }, { tool: "set_song", args: { key } }], three).ok).toBe(true);
    expect(scoreRequest(tempoAndKey, [{ tool: "set_song", args: { bpm: 90 } }], three)).toEqual({ ok: false, reason: "função certa, valores errados" });
  });
  it("aceita uma faixa quando o pedido é vago, e recusa a direção errada", () => {
    const by = (db: number) => scoreRequest(quieter, [{ tool: "mix_part", args: { part_id: "bateria", volume_change_db: db } }], three).ok;
    expect([-3, -6, -12].map(by)).toEqual([true, true, true]);
    expect([3, -20].map(by)).toEqual([false, false]);
  });
  it("recusa a parte errada, a função errada e nenhuma função", () => {
    expect(scoreRequest(quieter, [{ tool: "mix_part", args: { part_id: "baixo", volume_change_db: -3 } }], three).ok).toBe(false);
    expect(scoreRequest(quieter, [{ tool: "remove_part", args: { part_id: "bateria" } }], three).reason).toBe("função errada");
    expect(scoreRequest(quieter, [], three).reason).toContain("nenhuma função");
  });
  it("recusa mudanças que ninguém pediu e mudanças repetidas", () => {
    const right = { tool: "edit_notes", args: { part_id: "teclado-base", operation: "transpose", semitones: 12 } };
    expect(scoreRequest(octave, [right, { tool: "remove_part", args: { part_id: "baixo" } }], three).reason).toContain("remove_part");
    expect(scoreRequest(octave, [right, { tool: "transport", args: { action: "pause" } }], three).ok).toBe(false);
    expect(scoreRequest(octave, [right, right], three).reason).toBe("repetiu a mudança");
    expect(scoreRequest(octave, [right, { tool: "transport", args: { action: "play" } }], three).ok).toBe(true);
  });
  it("em um pedido duplo, exige as duas chamadas, em qualquer ordem", () => {
    const tempo = { tool: "set_song", args: { bpm: 120 } };
    const mute = { tool: "mix_part", args: { part_id: "teclado-base", muted: true } };
    const both = ask([[{ tool: "set_song", args: { bpm: 120 } }, { tool: "mix_part", args: { part_id: "teclado-base", muted: true } }]]);
    const score = (...calls: { tool: string; args: unknown }[]) => scoreRequest(both, calls, three);
    expect(score(tempo, mute)).toEqual({ ok: true, reason: "certo" });
    expect(score(mute, tempo).ok).toBe(true);
    expect(score(tempo).reason).toBe("fez só uma parte do pedido: faltou acertar mix_part");
    expect(score(mute, { tool: "set_song", args: { bpm: 90 } }).reason).toBe("fez só uma parte do pedido: faltou acertar set_song");
    expect(score(tempo, mute, { tool: "remove_part", args: { part_id: "baixo" } }).reason).toContain("não foi pedido: remove_part");
    expect(score({ tool: "history", args: { action: "undo" } }).reason).toBe("função errada");
  });
  it("não mistura chamadas de alternativas diferentes nem usa a mesma chamada duas vezes", () => {
    const solo = (part_id: string) => ({ tool: "mix_part" as const, args: { part_id, solo: true } });
    const mute = { tool: "mix_part" as const, args: { part_id: "teclado-base", muted: true } };
    const only = ask([[solo("baixo"), solo("bateria")], mute]);
    expect(scoreRequest(only, [solo("bateria"), solo("baixo")], three).ok).toBe(true);
    expect(scoreRequest(only, [mute], three).ok).toBe(true);
    expect(scoreRequest(only, [solo("baixo")], three).ok).toBe(false);
    expect(scoreRequest(only, [solo("baixo"), mute], three).ok).toBe(false);
    // A primeira esperada aceita as duas chamadas; a segunda, só uma delas.
    const wide = ask([[{ tool: "set_instrument" }, { tool: "set_instrument", args: { part_id: "baixo", instrument: "bass_synth" } }]]);
    const bass = { tool: "set_instrument", args: { part_id: "baixo", instrument: "bass_synth" } };
    expect(scoreRequest(wide, [bass, { tool: "set_instrument", args: { part_id: "teclado-base", instrument: "organ" } }], three).ok).toBe(true);
    expect(scoreRequest(wide, [bass], three).ok).toBe(false);
  });
  it("abaixar duas vezes a mesma parte conta como repetição", () => {
    const down = { tool: "mix_part", args: { part_id: "bateria", volume_change_db: -6 } };
    expect(scoreRequest(quieter, [down, down], three).reason).toBe("repetiu a mudança");
  });
  it("ignora uma chamada a mais que não muda nada", () => {
    const key = (tonic: string) => ({ tool: "set_song", args: { key: { tonic, mode: "minor" } } });
    expect(scoreRequest(pad, [key("A"), newPad], three).ok).toBe(true);
    expect(scoreRequest(pad, [key("D"), newPad], three).ok).toBe(false);
  });
  it("deixa ajustar a parte que acabou de ser criada, mas não as outras", () => {
    expect(scoreRequest(pad, [newPad, { tool: "mix_part", args: { part_id: "pad-suave", volume_change_db: -6 } }], three)).toEqual({ ok: true, reason: "certo" });
    expect(scoreRequest(pad, [newPad, { tool: "mix_part", args: { part_id: "baixo", volume_change_db: -6 } }], three).ok).toBe(false);
    expect(scoreRequest(pad, [newPad, { tool: "mix_part", args: { part_id: "outro-id", volume_change_db: -6 } }], three).reason).toContain("a música recusaria");
  });
  it("recusa chamadas inválidas e as que a música não aceita", () => {
    expect(scoreRequest(tempoAndKey, [{ tool: "set_song", args: { bpm: 900 } }], three).reason).toContain("chamada inválida");
    expect(scoreRequest(tempoAndKey, [{ tool: "inventada", args: {} }], three).ok).toBe(false);
    const captured = ask([{ tool: "add_part", args: { name: "x", instrument: "piano", events_from: "captured" } }]);
    const call = { tool: "add_part", args: { name: "piano", instrument: "piano", events_from: "captured" } };
    expect(scoreRequest(captured, [call], three).reason).toContain("a música recusaria");
    expect(scoreRequest(captured, [call], three, CAPTURES.melodia).ok).toBe(true);
  });
});

describe("o que a pessoa não pediu", () => {
  const answer = (id: string, ...calls: [tool: string, args: Record<string, unknown>][]) => {
    const sample = samplesOf("pedido").find((r) => r.id === id)!;
    return scoreRequest(sample, calls.map(([tool, args]) => ({ tool, args })), SONGS[sample.fixture], captureFor(sample));
  };
  const sung = (args: Record<string, unknown>) => ({ name: "teclado", instrument: "electric_piano", events_from: "captured", ...args });
  const wrong = (...fields: string[]) => ({ ok: false, reason: `função certa, mas mudou o que não foi pedido: ${fields.join(", ")}` });
  const right = { ok: true, reason: "certo" };

  it("na mixagem, recusa outro campo que muda o som", () => {
    expect(answer("pedido-32", ["mix_part", { part_id: "bateria", volume_change_db: -3, muted: true, echo: 1 }])).toEqual(wrong("muted", "echo"));
    expect(answer("pedido-34", ["mix_part", { part_id: "bateria", muted: true }], ["mix_part", { part_id: "bateria", volume_db: -40, darkness: 1 }])).toEqual(wrong("volume_db", "darkness"));
    expect(answer("pedido-32", ["mix_part", { part_id: "bateria", volume_change_db: -3, volume_db: -6, muted: false, echo: 0 }])).toEqual(right);
  });
  it("em set_song, recusa outro andamento ou outro tom", () => {
    expect(answer("pedido-04", ["set_song", { loop_bars: 8, bpm: 200, key: { tonic: "C", mode: "major" } }])).toEqual(wrong("bpm", "key"));
    expect(answer("pedido-04", ["set_song", { loop_bars: 8, bpm: 110, key: { tonic: "A", mode: "minor" } }])).toEqual(right);
  });
  it("no que foi cantado, exige as notas como saíram", () => {
    expect(answer("pedido-11", ["add_part", sung({ pattern: "block_chords" })])).toEqual(wrong("pattern"));
    expect(answer("pedido-22", ["replace_part_events", { part_id: "baixo", events_from: "captured", pattern: "arpeggio_up" }])).toEqual(wrong("pattern"));
    expect(answer("pedido-11", ["add_part", sung({ name: "teclado base" })], ["edit_notes", { part_id: "teclado-base", operation: "arpeggiate" }]).ok).toBe(false);
    expect(answer("pedido-11", ["add_part", sung({ pattern: "as_is", step_beats: 0.25 })])).toEqual(right);
  });
  it("aceita repetir a frase inteira ou não repetir, mas não cortar a frase", () => {
    const repeat = (repeat_bars?: number) => answer("pedido-11", ["add_part", sung({ repeat_bars })]);
    expect([undefined, 2, 4].map((bars) => repeat(bars).ok)).toEqual([true, true, true]);
    expect(repeat(1)).toEqual(wrong("repeat_bars"));
    // Os dois compassos desta batida são iguais: repetir um só soa do mesmo jeito.
    expect(answer("pedido-21", ["replace_part_events", { part_id: "bateria", events_from: "captured", repeat_bars: 1 }])).toEqual(right);
  });
  it("ajustar no tempo precisa ajustar, e na grade certa", () => {
    const quantize = (args: Record<string, unknown>) => answer("pedido-26", ["edit_notes", { part_id: "teclado-base", operation: "quantize", ...args }]);
    expect([{}, { strength: 1 }, { strength: 0.8 }, { step_beats: 0.5 }, { step_beats: 1, strength: 0.6 }].map((a) => quantize(a).ok)).toEqual(Array(5).fill(true));
    expect([{ strength: 0 }, { strength: 0.2 }, { step_beats: 4 }].map((a) => quantize(a).ok)).toEqual([false, false, false]);
  });
  it("no arpejo, o passo é livre e pode vir em duas chamadas", () => {
    expect(answer("pedido-25", ["edit_notes", { part_id: "teclado-base", operation: "arpeggiate", pattern: "arpeggio_up", step_beats: 0.25 }])).toEqual(right);
    expect(answer("pedido-25", ["edit_notes", { part_id: "teclado-base", operation: "arpeggiate", pattern: "arpeggio_up", step_beats: 4 }])).toEqual(wrong("step_beats"));
    expect(answer("pedido-16", ["add_part", sung({ step_beats: 0.25, pattern: "arpeggio_down", repeat_bars: 2 })])).toEqual(right);
    expect(answer("pedido-16", ["add_part", sung({})], ["edit_notes", { part_id: "teclado", operation: "arpeggiate", pattern: "arpeggio_up" }])).toEqual(right);
    expect(answer("pedido-16", ["add_part", sung({})]).ok).toBe(false);
    for (const pattern of ["as_is", "arpeggio_up", "arpeggio_updown"]) expect(answer("pedido-12", ["add_part", sung({ instrument: "pluck", pattern })])).toEqual(right);
    expect(answer("pedido-12", ["add_part", sung({ instrument: "pluck", pattern: "block_chords" })]).ok).toBe(false);
  });
  it("a parte nova pode ganhar um ajuste de som, mas não nascer muda nem com outras notas", () => {
    const then = (tool: string, args: Record<string, unknown>) => answer("pedido-15", ["add_part", sung({ name: "baixo", instrument: "bass_synth" })], [tool, { part_id: "baixo", ...args }]);
    expect(then("mix_part", { darkness: 0.3, volume_change_db: 2 })).toEqual(right);
    expect(then("mix_part", { muted: true }).ok).toBe(false);
    expect(then("mix_part", { volume_db: -40 }).ok).toBe(false);
    expect(then("edit_notes", { operation: "transpose", semitones: 5 }).ok).toBe(false);
    expect(then("set_instrument", { instrument: "organ" }).ok).toBe(false);
  });
});

describe("metas", () => {
  it("só passa ou reprova quando o que falta não muda o resultado", () => {
    expect(judge(0, 0, 40, 0.9)).toBe("sem gravações");
    expect(judge(36, 40, 0, 0.9)).toBe("passou");
    expect(judge(35, 40, 0, 0.9)).toBe("não passou");
    expect(judge(4, 4, 36, 0.9)).toBe("incompleto");
    expect(judge(37, 38, 2, 0.9)).toBe("passou");
    expect(judge(0, 5, 35, 0.9)).toBe("não passou");
  });
  it("calcula percentis com valores que aconteceram", () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([5], 95)).toBe(5);
    expect(percentile([30, 10, 20, 40], 50)).toBe(20);
    expect(percentile(Array.from({ length: 100 }, (_, i) => i + 1), 95)).toBe(95);
  });
});
