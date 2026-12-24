import { readFileSync } from "node:fs";
import { SampleUploadSchema, SongSchema, CaptureSchema, TOOL_NAMES, applyCommand, isSongCommand, parseCommand, pitchToMidi } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { CAPTURES, SONGS, captureFor, contextFor } from "../src/fixtures.ts";
import { SAMPLES, callsOf } from "../src/manifest.ts";
import { samplesOf } from "../src/recordings.ts";
import { HIT_TOLERANCE_SEC, scoreRequest } from "../src/score.ts";

const requests = samplesOf("pedido");

describe("roteiro", () => {
  it("tem 10 melodias, 10 batidas, 40 pedidos e 4 calibrações, com ids únicos e válidos", () => {
    expect(["melodia", "batida", "pedido", "calibracao"].map((k) => samplesOf(k as "melodia").length)).toEqual([10, 10, 40, 4]);
    expect(new Set(SAMPLES.map((s) => s.id)).size).toBe(SAMPLES.length);
    for (const s of SAMPLES) {
      expect(SampleUploadSchema.shape.id.safeParse(s.id).success, s.id).toBe(true);
      expect(s.id.startsWith(`${s.kind}-`), s.id).toBe(true);
    }
  });
  it("só importa @songdev/core, para abrir no navegador", () => {
    const source = readFileSync(new URL("../src/manifest.ts", import.meta.url), "utf8");
    expect([...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1])).toEqual(["@songdev/core"]);
    expect(source).not.toMatch(/\b(process|Buffer|require)\b|node:/);
  });
  it.each(samplesOf("melodia").map((m) => [m.id, m] as const))("%s cabe na voz e no loop", (_id, m) => {
    const midi = m.notes.map((n) => pitchToMidi(n.pitch)!);
    expect(Math.min(...midi)).toBeGreaterThanOrEqual(pitchToMidi("A3")!);
    expect(Math.max(...midi)).toBeLessThanOrEqual(pitchToMidi("C5")!);
    expect(Math.max(...midi) - Math.min(...midi)).toBeLessThanOrEqual(12);
    expect(m.bpm).toBeGreaterThanOrEqual(80);
    expect(m.bpm).toBeLessThanOrEqual(120);
    const end = Math.max(...m.notes.map((n) => n.startBeat + n.beats));
    expect(end % 4).toBe(0);
    expect(end / 4).toBeGreaterThanOrEqual(2);
    expect(end / 4).toBeLessThanOrEqual(4);
    m.notes.slice(1).forEach((n, i) => expect(n.startBeat).toBeGreaterThanOrEqual(m.notes[i]!.startBeat + m.notes[i]!.beats));
  });
  it.each(samplesOf("batida").map((b) => [b.id, b] as const))("%s: as sílabas batem com as batidas", (_id, b) => {
    const drums = { tum: "kick", "pá": "snare", ts: "hihat_closed", tsss: "hihat_open" } as Record<string, string>;
    const tokens = b.syllables.split(" ").filter((t) => t !== "|");
    expect(tokens.filter((t) => t !== "–").map((t) => drums[t])).toEqual(b.hits.map((h) => h.drum));
    const bars = b.syllables.split("|").map((bar) => bar.trim().split(" ").length);
    expect(new Set(bars).size).toBe(1);
    expect([4, 8, 16]).toContain(bars[0]);
    expect(b.hits.at(-1)!.startBeat).toBeLessThan(16);
    // Duas batidas vizinhas não podem disputar o mesmo som ouvido.
    b.hits.slice(1).forEach((h, i) => expect(((h.startBeat - b.hits[i]!.startBeat) * 60) / b.bpm).toBeGreaterThan(2 * HIT_TOLERANCE_SEC));
  });
  it("calibra os quatro sons usados nas batidas, com 5 repetições", () => {
    const calibrated = new Set(samplesOf("calibracao").map((c) => c.drum));
    expect(new Set(samplesOf("batida").flatMap((b) => b.hits.map((h) => h.drum)))).toEqual(calibrated);
    expect(samplesOf("calibracao").every((c) => c.repetitions === 5)).toBe(true);
  });
});

describe("pedidos", () => {
  // As frases foram escritas antes das seções, e mudar a ordem delas perderia as gravações.
  const tools = new Set(TOOL_NAMES.filter((name) => !["set_sections", "edit_section", "place_part"].includes(name)));
  it("cobre as 10 funções que não são de seções, com frases diferentes", () => {
    expect(new Set(requests.flatMap((r) => r.accept.flatMap(callsOf).map((a) => a.tool)))).toEqual(tools);
    expect(new Set(requests.map((r) => r.phrase)).size).toBe(40);
    expect(requests.filter((r) => r.accept.length > 1).length).toBeGreaterThanOrEqual(5);
    // As 10 funções também aparecem sozinhas: um pedido duplo errado não diz qual das duas falhou.
    expect(new Set(requests.filter((r) => r.accept.every((a) => callsOf(a).length === 1)).flatMap((r) => r.accept.flatMap(callsOf).map((a) => a.tool)))).toEqual(tools);
    expect(requests.filter((r) => r.accept.some((a) => callsOf(a).length > 1)).map((r) => r.id)).toEqual(["pedido-01", "pedido-14", "pedido-24", "pedido-35"]);
  });
  it.each(requests.map((r) => [r.id, r.phrase, r] as const))("%s: %s", (_id, _phrase, r) => {
    const song = SONGS[r.fixture];
    for (const accepted of r.accept.flatMap(callsOf)) {
      const parsed = parseCommand(accepted.tool, accepted.args);
      expect(parsed, JSON.stringify(parsed)).toMatchObject({ ok: true });
      if (!parsed.ok || !isSongCommand(parsed.command)) continue;
      const applied = applyCommand(song, parsed.command, { capture: captureFor(r), newId: () => "nova" });
      expect(applied, JSON.stringify(applied)).toMatchObject({ ok: true });
      if (applied.ok) expect(applied.song).not.toEqual(song);
    }
    // A própria resposta esperada precisa passar na correção.
    for (const alternative of r.accept) {
      const calls = callsOf(alternative).map(({ tool, args }) => ({ tool, args }));
      expect(scoreRequest(r, calls, song, captureFor(r))).toEqual({ ok: true, reason: "certo" });
      expect(scoreRequest(r, [...calls].reverse(), song, captureFor(r)).ok).toBe(true);
    }
  });
  it("só usa a captura quando existe uma, e pede para cantar quando não existe", () => {
    for (const r of requests) {
      const captured = r.accept.flatMap(callsOf).some((a) => a.args?.events_from === "captured");
      expect(captured, r.id).toBe(r.capture !== undefined);
      if (r.accept.flatMap(callsOf).some((a) => a.args?.needs_capture)) expect(r.capture, r.id).toBeUndefined();
    }
  });
});

describe("músicas de apoio", () => {
  it("são válidas e têm ids fixos", () => {
    for (const song of Object.values(SONGS)) expect(SongSchema.safeParse(song).success).toBe(true);
    for (const capture of Object.values(CAPTURES)) expect(CaptureSchema.safeParse(capture).success).toBe(true);
    expect(SONGS.vazia.parts).toEqual([]);
    expect(SONGS.tres_partes.parts.map((p) => [p.id, p.instrument])).toEqual([["teclado-base", "electric_piano"], ["baixo", "bass_electric"], ["bateria", "drum_kit"]]);
  });
  it("só deixa a música parada quando o pedido é para tocar", () => {
    const stopped = requests.filter((r) => !contextFor(r).playing);
    expect(stopped.map((r) => r.phrase)).toEqual(["Toca aí pra eu ouvir."]);
  });
});
