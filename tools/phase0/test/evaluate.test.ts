import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Brain, BrainDecision, BrainInput } from "@songdev/server";
import { beatsToSeconds, pitchToMidi } from "@songdev/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SYNTHETIC_MARKER } from "../src/env.ts";
import { evaluate, readOptions } from "../src/evaluate.ts";
import { callsOf } from "../src/manifest.ts";
import { samplesOf, type BeatResult, type MelodyResult } from "../src/recordings.ts";
import { goals, renderReport, verdictText, type ReportInput } from "../src/report.ts";
import { estimate, runRequests } from "../src/requests.ts";
import { scoreHits, scoreNotes } from "../src/score.ts";

const requests = samplesOf("pedido");
const answer = (i: number): BrainDecision => {
  return { calls: callsOf(requests[i]!.accept[0]!).map(({ tool, args }) => ({ tool, args })), usage: { inputTokens: 1000, outputTokens: 100, usd: 0.00225 } };
};
const brain = (decide: (input: BrainInput) => Promise<BrainDecision>): Brain => ({ kind: "helium", model: "gemini-helium", decide });
const limit = () => Object.assign(new Error("acabou o limite"), { status: 429 });

const heardNotes = (id: number, keep = 1, transposition = id % 2 ? -12 : -3) => {
  const sample = samplesOf("melodia")[id]!;
  const heard = sample.notes.slice(0, Math.ceil(sample.notes.length * keep)).map((n) => ({ midi: pitchToMidi(n.pitch)! + transposition, startSec: 0.5 + beatsToSeconds(n.startBeat, sample.bpm), durationSec: beatsToSeconds(n.beats, sample.bpm) - 0.08 }));
  return { sample, result: { heard, score: scoreNotes(sample, heard), detectMs: 12 } } satisfies MelodyResult;
};
const heardHits = (id: number, wrong = false) => {
  const sample = samplesOf("batida")[id]!;
  const heard = sample.hits.map((h, i) => ({ drum: wrong && i === 1 ? ("tom" as const) : h.drum, startSec: beatsToSeconds(h.startBeat, sample.bpm) }));
  const run = { heard, score: scoreHits(sample, heard) };
  return { sample, result: { plain: run, calibrated: null, detectMs: 5 } } satisfies BeatResult;
};
const base = { date: new Date("2026-12-22T15:00:00Z"), source: "data/samples", synthetic: false };

describe("pedidos em sequência", () => {
  it("manda texto, captura e contexto, com pausa entre as chamadas", async () => {
    const inputs: BrainInput[] = [];
    const sleep = vi.fn(async () => {});
    const results = await runRequests({ brain: brain(async (input) => { inputs.push(input); return answer(inputs.length - 1); }), samples: requests, pauseMs: 7000, sleep });
    expect(results.every((r) => r.status === "avaliado" && r.score.ok)).toBe(true);
    expect(sleep).toHaveBeenCalledTimes(39);
    expect(inputs[0]).toMatchObject({ text: requests[0]!.phrase });
    expect(inputs[0]!.audio).toBeUndefined();
    expect(inputs.filter((i) => i.capture)).toHaveLength(requests.filter((r) => r.capture).length);
  });
  it("com áudio, não manda a frase escrita e não chama para o que falta gravar", async () => {
    const decide = vi.fn(async (_input: BrainInput) => answer(1));
    const results = await runRequests({ brain: brain(decide), samples: requests.slice(0, 3), pauseMs: 0, readAudio: (id) => (id === "pedido-02" ? new Uint8Array([1, 2, 3]) : null) });
    expect(results.map((r) => r.status)).toEqual(["sem gravação", "avaliado", "sem gravação"]);
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide.mock.calls[0]![0]).toMatchObject({ audio: { mimeType: "audio/wav", base64: "AQID" } });
    expect(decide.mock.calls[0]![0].text).toBeUndefined();
  });
  it("espera no limite de uso e, se continuar, para de chamar", async () => {
    const sleep = vi.fn(async (_ms: number) => {});
    let first = true;
    const recovered = await runRequests({ brain: brain(async () => { if (first) { first = false; throw limit(); } return answer(0); }), samples: requests.slice(0, 1), pauseMs: 0, sleep });
    expect(recovered[0]!.status).toBe("avaliado");
    expect(sleep.mock.calls.at(-1)![0]).toBeGreaterThan(60_000);
    const decide = vi.fn(async (): Promise<BrainDecision> => { throw limit(); });
    const stopped = await runRequests({ brain: brain(decide), samples: requests.slice(0, 5), pauseMs: 0, sleep });
    expect(decide).toHaveBeenCalledTimes(2);
    expect(stopped.map((r) => r.status)).toEqual(Array(5).fill("erro"));
  });
  it("não conta falha do serviço como resposta errada", async () => {
    let n = 0;
    const results = await runRequests({ brain: brain(async () => { if (n++ === 1) throw new Error("rede"); return answer(n - 1); }), samples: requests.slice(0, 3), pauseMs: 0 });
    expect(goals({ ...base, requests: { results, mode: "áudio", brain: "x", offline: false } })[0]).toMatchObject({ correct: 2, total: 2, pending: 1 });
  });
  it("estima o custo pelo tamanho real do prompt, das funções e da música", async () => {
    const server = await import("@songdev/server");
    const real = estimate(server, requests);
    // Uma revisão independente contou de 5.400 a 6.200 tokens antes do áudio. A folga é para o prompt poder mudar.
    expect(real.inputTokens).toBeGreaterThan(5000);
    expect(real.inputTokens).toBeLessThan(9000);
    expect(real.usd).toBeCloseTo(40 * (real.inputTokens * 1.5e-6 + real.outputTokens * 7.5e-6));
    const longer = estimate({ ...server, SYSTEM_PROMPT: server.SYSTEM_PROMPT.repeat(2) }, requests);
    expect(longer.inputTokens).toBeGreaterThan(real.inputTokens + 2500);
    expect(estimate(server, [])).toMatchObject({ usd: 0 });
  });
});

describe("relatório", () => {
  const missing = (kind: "melodia" | "batida") => samplesOf(kind).map((sample) => ({ sample, result: null }));
  it("sem nada gravado, nenhuma meta passa", () => {
    const input: ReportInput = {
      ...base, melodies: missing("melodia") as MelodyResult[], beats: { results: missing("batida") as BeatResult[], calibrated: [], notCalibrated: ["calibracao-kick"] },
      requests: { results: requests.map((sample) => ({ sample, status: "sem gravação" })), mode: "áudio", brain: "gemini-helium", offline: false },
    };
    expect(goals(input).map((g) => g.verdict)).toEqual(["sem gravações", "sem gravações", "sem gravações"]);
    const text = renderReport(input);
    expect(text).not.toMatch(/\*\*passou|NaN|undefined|null|Infinity/);
    expect(text).toContain("## Falta gravar");
    for (const id of ["melodia-01", "batida-10", "pedido-40", "calibracao-kick"]) expect(text).toContain(id);
  });
  it("mostra metas, matriz, latência, custo e piores casos", async () => {
    let i = 0;
    const results = await runRequests({ brain: brain(async () => (++i === 6 ? { calls: [{ tool: "remove_part", args: { part_id: "baixo" } }] } : answer(i - 1))), samples: requests, pauseMs: 0 });
    const text = renderReport({
      ...base, melodies: samplesOf("melodia").map((_, k) => heardNotes(k, k === 3 ? 0.5 : 1)),
      beats: { results: samplesOf("batida").map((_, k) => heardHits(k, k === 0)), calibrated: [], notCalibrated: [] },
      requests: { results, mode: "áudio", brain: "gemini-helium", offline: false },
    });
    expect(text).toMatch(/\| Notas cantadas \| 90% \| \d+,\d% \(\d+ de \d+\) \| \*\*passou\*\*/);
    expect(text).toMatch(/\| Pedidos \| 90% \| 97,5% \(39 de 40\) \| \*\*passou\*\*/);
    expect(text).toMatch(/-12,0 st/);
    expect(text).toContain("| caixa |");
    expect(text).toMatch(/p50 de \d+ ms e p95 de \d+ ms/);
    expect(text).toMatch(/39\.000 de entrada e 3\.900 de saída\. Custo: US\$ 0,0878/);
    expect(text).toMatch(/melodia-04[\s\S]*Pedido: E4, E4[\s\S]*Ouvido: E4, E4[\s\S]*faltou/);
    expect(text).toContain("Pedidos com duas ações na mesma frase: 4 de 4 certos");
    expect(text).toMatch(/pedido-06[\s\S]*Esperado: `transport\(action: "pause"\)`[\s\S]*Veio: `remove_part/);
    expect(text).not.toMatch(/NaN|undefined|Infinity/);
    const widths = text.split("\n").filter((l) => l.startsWith("|")).map((l) => l.replaceAll("\\|", "").split("|").length);
    expect(Math.min(...widths)).toBeGreaterThan(3);
  });
  it("pede uma conferência quando todas as melodias saem com a mesma oitava de diferença", () => {
    const render = (...transpositions: number[]) => {
      const input = { ...base, melodies: transpositions.map((t, k) => heardNotes(k, 1, t)) };
      return { verdict: verdictText(goals(input)[0]!), text: renderReport(input) };
    };
    const flagged = render(-12, -12.3, -11.8);
    expect(flagged.verdict).toMatch(/^incompleto|^passou/);
    expect(flagged.verdict).toContain("confira a oitava");
    expect(flagged.text).toContain("todas as melodias com a mesma oitava de diferença");
    expect(flagged.text).toContain("uma oitava abaixo");
    expect(render(12, 12).text).toContain("uma oitava acima");
    for (const other of [render(-12, 0, -12), render(0, 0.4, -0.3), render(3, 4, 2), render(-12)]) {
      expect(other.verdict).toBe("passou");
      expect(other.text).not.toContain("mesma oitava de diferença");
    }
  });
  it("mostra o deslize e o erro de duração de cada melodia", () => {
    const { sample, result } = heardNotes(2);
    const heard = result.heard.map((n, i) => ({ ...n, midi: n.midi + (1.2 * i) / (sample.notes.length - 1) }));
    const text = renderReport({ ...base, melodies: [{ sample, result: { heard, score: scoreNotes(sample, heard), detectMs: 1 } }] });
    expect(text).toMatch(/\| Transposição \| Deslize \|/);
    expect(text).toMatch(/melodia-03[^\n]*\| 100% \|[^\n]*\| \+1,2 st \|[^\n]*\| 80 ms \|/);
    expect(text).not.toContain("Piores casos");
  });
  it("marca o áudio sintético, o texto e o modo sem chave", async () => {
    let i = 0;
    const results = await runRequests({ brain: brain(async () => answer(i++)), samples: requests, pauseMs: 0 });
    const render = (synthetic: boolean, offline: boolean) =>
      renderReport({ ...base, synthetic, melodies: samplesOf("melodia").map((_, k) => heardNotes(k)), requests: { results, mode: "texto", brain: "x", offline } });
    const text = render(true, true);
    expect(text.split("\n")[0]).toContain("SINTÉTICO");
    expect(text).toContain("passou (sintético, não vale como prova)");
    expect(text).toContain("passou (modo sem chave, NÃO é o Helium)");
    expect(render(false, false)).toContain("passou (só por texto, falta a voz)");
    expect(render(false, false)).not.toMatch(/SINTÉTICO|modo sem chave/);
  });
});

describe("linha de comando", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  it("lê as opções e recusa as erradas", () => {
    expect(readOptions(["--ajuda"])).toBeNull();
    expect(readOptions(["--only", "batida", "--text", "--pausa", "2"])).toMatchObject({ only: "batida", text: true, pauseMs: 2000, synthetic: false });
    expect(() => readOptions(["--only", "tudo"])).toThrow(/melodia, batida, pedido/);
    expect(() => readOptions(["--pausa", "x"])).toThrow();
    expect(() => readOptions(["--nada"])).toThrow();
  });
  it("não mistura o relatório sintético com o de verdade, nem se esquecerem a opção", () => {
    const real = readOptions([])!;
    const synthetic = readOptions(["--sintetico"])!;
    expect(synthetic.out).not.toBe(real.out);
    expect(synthetic.samples).not.toBe(real.samples);
    const dir = mkdtempSync(join(tmpdir(), "fase0-"));
    writeFileSync(join(dir, SYNTHETIC_MARKER), "");
    expect(readOptions(["--samples", dir])).toMatchObject({ synthetic: true, out: synthetic.out });
  });
  it("com chave, avisa o custo antes e manda o áudio ao Helium (rede trocada)", async () => {
    vi.stubEnv("GEMINI_API_KEY", "chave-de-teste");
    const dir = mkdtempSync(join(tmpdir(), "fase0-"));
    writeFileSync(join(dir, "pedido-01.wav"), "áudio de teste");
    const log: string[] = [];
    const bodies: string[] = [];
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      expect(log[0]).toMatch(/1 chamadas? ao Helium[\s\S]*US\$ 0,02[\s\S]*[5-8]\.\d00 tokens de entrada/);
      bodies.push(await new Request(input, init).text());
      return new Response(JSON.stringify({
        candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "set_song", args: { bpm: 120 } } }, { functionCall: { name: "mix_part", args: { part_id: "teclado-base", muted: true } } }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 5000, candidatesTokenCount: 20 },
      }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const input = await evaluate(readOptions(["--samples", dir, "--only", "pedido", "--pausa", "0"])!, (line) => log.push(line));
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain(Buffer.from("áudio de teste").toString("base64"));
    expect(bodies[0]).not.toContain(requests[0]!.phrase);
    expect(goals(input)[0]).toMatchObject({ correct: 1, total: 1, pending: 39, verdict: "incompleto" });
    expect(renderReport(input)).toContain("5.000 de entrada e 20 de saída");
  });
  it("sem chave, pula os pedidos e diz por quê", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const dir = mkdtempSync(join(tmpdir(), "fase0-"));
    const input = await evaluate(readOptions(["--samples", dir, "--text"])!, () => {});
    expect(input.requests).toEqual({ skipped: expect.stringContaining("GEMINI_API_KEY") });
    expect(input.melodies!.every((m) => m.result === null)).toBe(true);
    expect(renderReport(input)).toContain("**não avaliado**");
  });
});
