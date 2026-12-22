import { ApiError, type GenerateContentParameters, type GenerateContentResponse } from "@google/genai";
import { emptySong, toolDeclarations } from "@songdev/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CancelledError, createBrain, HeliumBrain, runTurn, SYSTEM_PROMPT, type HeliumOptions } from "../src/index.ts";
import { bass, call, context, openStore, sung } from "./helpers.ts";

const KEY = "AIzaSyTESTE-chave_que-nao_existe_0123456";
type Reply = unknown | ((params: GenerateContentParameters) => unknown);

/** Cliente falso: responde na ordem e guarda cada pedido. Erros são lançados. */
function setup(replies: Reply[], options: Partial<HeliumOptions> = {}) {
  const requests: GenerateContentParameters[] = [];
  const client = {
    models: {
      async generateContent(params: GenerateContentParameters) {
        requests.push(params);
        const reply = replies[requests.length - 1];
        const value = typeof reply === "function" ? await reply(params) : reply;
        if (value instanceof Error) throw value;
        return value as GenerateContentResponse;
      },
    },
  };
  return { requests, brain: new HeliumBrain({ apiKey: KEY, client, retryDelayMs: 1, ...options }) };
}
const answer = (parts: unknown[], extra: object = {}) => ({ candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }], ...extra });
const input = { song: emptySong(), context, text: "um baixo" };
const hangs = ({ config }: GenerateContentParameters) => new Promise((_, reject) => config!.abortSignal!.addEventListener("abort", () => reject(config!.abortSignal!.reason)));

afterEach(() => { vi.restoreAllMocks(); });

describe("pedido ao Helium", () => {
  it("manda modelo, instruções, funções e raciocínio mínimo, sem temperature, topP ou topK", async () => {
    const { brain, requests } = setup([answer([{ text: "ok" }])]);
    await brain.decide(input);
    const { model, config, contents } = requests[0]!;
    expect(model).toBe("gemini-helium");
    expect(config).toMatchObject({
      systemInstruction: SYSTEM_PROMPT,
      thinkingConfig: { thinkingLevel: "MINIMAL" },
      toolConfig: { functionCallingConfig: { mode: "VALIDATED" } },
      tools: [{ functionDeclarations: toolDeclarations() }],
    });
    expect(Object.keys(config!).sort()).toEqual(["abortSignal", "automaticContinuation", "maxOutputTokens", "systemInstruction", "thinkingConfig", "toolConfig", "tools"]);
    const parts = (contents as { role: string; parts: { text?: string }[] }[])[0]!.parts;
    expect(parts).toHaveLength(1);
    expect(parts[0]!.text).toContain('"um baixo"');
    expect(JSON.stringify(requests[0])).not.toContain(KEY);
  });

  it("manda o áudio como inlineData e resume o canto sem listar as notas", async () => {
    const { brain, requests } = setup([answer([{ text: "ok" }])]);
    await brain.decide({ song: emptySong(), context, audio: { mimeType: "audio/wav", base64: "UklGRg==" }, capture: sung });
    const parts = (requests[0]!.contents as { parts: { text?: string }[] }[])[0]!.parts;
    expect(parts[1]).toEqual({ inlineData: { mimeType: "audio/wav", data: "UklGRg==" } });
    expect(parts[0]!.text).toContain('"count":3');
    expect(parts[0]!.text).toContain("A3 (219.4 Hz)");
    expect(parts[0]!.text).not.toContain("A3@");
  });

  it("explica na segunda tentativa o que foi recusado", async () => {
    const { brain, requests } = setup([answer([{ text: "ok" }])]);
    await brain.decide({ ...input, retry: { calls: [call("mix_part", { part_id: "x" })], errors: ['não achei a parte "x"'] } });
    const text = (requests[0]!.contents as { parts: { text: string }[] }[])[0]!.parts[0]!.text;
    expect(text).toContain('mix_part {"part_id":"x"}\n  refused: não achei a parte "x"');
  });

  it("lê as opções do ambiente", () => {
    expect(createBrain({})).toMatchObject({ kind: "offline", model: null });
    expect(createBrain({ GEMINI_API_KEY: "  " }).kind).toBe("offline");
    expect(createBrain({ GEMINI_API_KEY: KEY, GEMINI_HELIUM_MODEL: "", GEMINI_THINKING_LEVEL: "" })).toMatchObject({ kind: "helium", model: "gemini-helium" });
    expect(createBrain({ GEMINI_API_KEY: KEY, GEMINI_HELIUM_MODEL: "outro", GEMINI_THINKING_LEVEL: "high" }).model).toBe("outro");
    expect(() => createBrain({ GEMINI_API_KEY: KEY, GEMINI_THINKING_LEVEL: "turbo" })).toThrow(/GEMINI_THINKING_LEVEL/);
    expect(JSON.stringify(createBrain({ GEMINI_API_KEY: KEY }))).not.toContain(KEY);
  });
});

describe("resposta do Helium", () => {
  it("lê funções na ordem, ignora o raciocínio e calcula o custo com ele", async () => {
    const { name, args } = { name: "add_part", args: bass().args };
    const { brain } = setup([answer(
      [{ text: "pensando", thought: true }, { functionCall: { name, args }, thoughtSignature: "abc" }, { functionCall: { name: "transport", args: { action: "play" } } }],
      { usageMetadata: { promptTokenCount: 4000, candidatesTokenCount: 300, thoughtsTokenCount: 200, totalTokenCount: 4500 } },
    )]);
    const decision = await brain.decide(input);
    expect(decision.calls).toEqual([{ tool: "add_part", args }, { tool: "transport", args: { action: "play" } }]);
    expect(decision.text).toBeUndefined();
    expect(decision.usage).toMatchObject({ inputTokens: 4000, outputTokens: 500 });
    expect(decision.usage!.usd).toBeCloseTo(0.00975, 10);
  });

  it.each([
    ["sem candidatos", {}, undefined],
    ["candidato vazio", { candidates: [{}] }, undefined],
    ["função malformada", { candidates: [{ finishReason: "MALFORMED_FUNCTION_CALL" }] }, /enrolei/],
    ["resposta cortada", { candidates: [{ finishReason: "MAX_TOKENS", content: {} }] }, /enrolei/],
    ["bloqueada", { promptFeedback: { blockReason: "SAFETY" } }, /Não posso atender/],
    ["recusada", { candidates: [{ finishReason: "SAFETY" }] }, /Não posso atender/],
  ])("não quebra com resposta %s", async (_, response, text) => {
    const decision = await setup([response]).brain.decide(input);
    expect(decision.calls).toEqual([]);
    if (text) expect(decision.text).toMatch(text);
    else expect(decision.text).toBeUndefined();
  });

  it.each([
    ["MAX_TOKENS", /enrolei/], ["CONTINUATION", /enrolei/], ["MALFORMED_FUNCTION_CALL", /enrolei/], ["TOO_MANY_TOOL_CALLS", /enrolei/], ["OTHER", /enrolei/],
    ["SAFETY", /Não posso atender/], ["PROHIBITED_CONTENT", /Não posso atender/],
  ])("não aplica a metade que chegou quando a resposta para em %s", async (finishReason, text) => {
    const store = await openStore();
    const parts = [{ text: "Pronto, coloquei o ba" }, { functionCall: { name: "set_song", args: { bpm: 90 } } }];
    const { brain, requests } = setup([{ candidates: [{ content: { parts }, finishReason }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20 } }]);
    const before = store.song;
    const r = await runTurn({ brain, store }, { text: "90 bpm, um baixo e uma bateria", context });
    expect(store.song).toBe(before);
    expect(r).toMatchObject({ actions: [], say: expect.stringMatching(text), usage: { inputTokens: 10, outputTokens: 20 } });
    expect(requests).toHaveLength(1);
  });

  it("função sem nome ou com argumentos errados não muda a música", async () => {
    const store = await openStore();
    const { brain, requests } = setup([
      answer([{ functionCall: {} }, { functionCall: { name: "set_song", args: { bpm: "rápido" } } }]),
      answer([{ functionCall: { name: "add_part", args: { name: "x" } } }]),
    ]);
    const before = store.song;
    const r = await runTurn({ brain, store }, { text: "x", context });
    expect(store.song).toBe(before);
    expect(r.actions).toMatchObject([{ tool: "add_part", ok: false }]);
    expect(requests).toHaveLength(2);
  });
});

describe("falhas do Gemini", () => {
  const api = (status: number, message = "erro") => new ApiError({ status, message: JSON.stringify({ error: { message } }) });

  it.each([["429", api(429)], ["503", api(503)], ["rede", new TypeError("fetch failed")]])("tenta de novo uma vez depois de %s", async (_, failure) => {
    const { brain, requests } = setup([failure, answer([{ text: "ok" }])]);
    expect((await brain.decide(input)).text).toBe("ok");
    expect(requests).toHaveLength(2);
  });

  it.each([
    [[api(429), api(429)], 429, /limite de uso/, 2],
    [[api(500), api(503)], 502, /problemas agora/, 2],
    [[new TypeError("fetch failed"), new TypeError("fetch failed")], 502, /internet/, 2],
    [[api(400, "API key not valid. Please pass a valid API key.")], 502, /chave do Gemini não foi aceita/, 1],
    [[api(403)], 502, /chave do Gemini não foi aceita/, 1],
    [[api(404)], 502, /gemini-helium não está disponível/, 1],
    [[api(400, "Invalid value")], 502, /configuração do app.*janela do servidor/, 1],
    [[api(400, "User location is not supported for the API use.")], 502, /configuração do app.*janela do servidor/, 1],
  ])("explica a falha em português (%#)", async (failures, status, message, attempts) => {
    const { brain, requests } = setup(failures);
    await expect(brain.decide(input)).rejects.toMatchObject({ name: "BrainError", status, message: expect.stringMatching(message) });
    expect(requests).toHaveLength(attempts);
  });

  it("desiste no prazo, inclusive durante a nova tentativa", async () => {
    const slow = setup([hangs], { timeoutMs: 30 });
    await expect(slow.brain.decide(input)).rejects.toMatchObject({ status: 504, message: expect.stringContaining("demorou demais") });
    expect(slow.requests).toHaveLength(1);
    const later = setup([api(503), hangs], { timeoutMs: 40 });
    await expect(later.brain.decide(input)).rejects.toMatchObject({ status: 504 });
    expect(later.requests).toHaveLength(2);
    const waiting = setup([api(503)], { timeoutMs: 30, retryDelayMs: 5_000 });
    await expect(waiting.brain.decide(input)).rejects.toMatchObject({ status: 504 });
    expect(waiting.requests).toHaveLength(1);
  });

  it("para na hora quando a página desiste, sem confundir com demora", async () => {
    const page = new AbortController();
    const { brain, requests } = setup([api(503), hangs]);
    const decision = brain.decide({ ...input, signal: page.signal });
    setTimeout(() => page.abort(), 20);
    await expect(decision).rejects.toThrow(CancelledError);
    expect(requests).toHaveLength(2);
    const waiting = setup([api(503)], { retryDelayMs: 5_000 });
    await expect(waiting.brain.decide({ ...input, signal: AbortSignal.timeout(20) })).rejects.toThrow(CancelledError);
    expect(waiting.requests).toHaveLength(1);
  });

  it("não deixa a chave aparecer no erro", async () => {
    const { brain } = setup([api(400, `chave ${KEY} e ${"QUJD".repeat(100)}`)]);
    const failure = await brain.decide(input).catch((e: unknown) => e as Error & { detail: string });
    expect(`${JSON.stringify(failure)} ${(failure as Error).stack} ${(failure as { detail: string }).detail}`).not.toMatch(/AIza|QUJDQUJD/);
  });
});

describe("SDK de verdade, com a rede trocada", () => {
  it("manda para a API do Gemini o corpo esperado, com a chave só no cabeçalho", async () => {
    const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(answer([{ functionCall: { name: "set_song", args: { bpm: 120 } } }])));
    const brain = new HeliumBrain({ apiKey: KEY });
    const decision = await brain.decide({ ...input, audio: { mimeType: "audio/ogg", base64: "T2dnUw==" } });
    expect(decision.calls).toEqual([{ tool: "set_song", args: { bpm: 120 } }]);
    const [url, init] = fetched.mock.calls[0]!;
    expect(String(url)).toMatch(/^https:\/\/generativelanguage\.googleapis\.com\/v1\/models\/gemini-helium:generateContent$/);
    expect(new Headers(init!.headers).get("x-goog-api-key")).toBe(KEY);
    const body = JSON.parse(String(init!.body));
    expect(body.generationConfig).toEqual({ maxOutputTokens: 16384, thinkingConfig: { thinkingLevel: "MINIMAL" } });
    expect(body.tools[0].functionDeclarations).toEqual(toolDeclarations());
    expect(body.toolConfig).toEqual({ functionCallingConfig: { mode: "VALIDATED" } });
    expect(Object.keys(body).sort()).toEqual(["contents", "generationConfig", "systemInstruction", "toolConfig", "tools"]);
    expect(body.contents[0].parts[1]).toEqual({ inlineData: { mimeType: "audio/ogg", data: "T2dnUw==" } });
    expect(String(init!.body)).not.toContain(KEY);
  });

  it("faz um pedido só quando a resposta vem em pedaços, e dois quando o servidor falha", async () => {
    const piece = { candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "set_song", args: { bpm: 90 } } }] }, finishReason: "CONTINUATION", continuationToken: "dG9r" }], continuationToken: "dG9r" };
    const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(answer([{ text: "ok" }]))).mockImplementationOnce(async () => Response.json(piece));
    expect(await new HeliumBrain({ apiKey: KEY }).decide(input)).toMatchObject({ calls: [], text: expect.stringContaining("enrolei") });
    expect(fetched).toHaveBeenCalledTimes(1);
    fetched.mockClear().mockImplementation(async () => Response.json({ error: { code: 503, message: "x", status: "UNAVAILABLE" } }, { status: 503 }));
    await expect(new HeliumBrain({ apiKey: KEY, retryDelayMs: 1 }).decide(input)).rejects.toMatchObject({ status: 502 });
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("entende o erro de chave inválida como o SDK o entrega", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } }, { status: 400 }));
    await expect(new HeliumBrain({ apiKey: KEY }).decide(input)).rejects.toMatchObject({ status: 502, message: expect.stringContaining("GEMINI_API_KEY") });
  });

  it("cancela o pedido de rede no prazo", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((_, init) => new Promise((_ok, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason))));
    await expect(new HeliumBrain({ apiKey: KEY, timeoutMs: 30 }).decide(input)).rejects.toMatchObject({ status: 504 });
  });
});
