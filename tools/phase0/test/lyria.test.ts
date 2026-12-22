import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GoogleGenAI } from "@google/genai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { finishWithLyria, type LyriaClient, type LyriaOptions } from "../src/lyria-finish.ts";
import { readWavInfo, repeatWav } from "../src/wav.ts";

/** WAV estéreo de 16 bits, com 8 kHz para o teste ficar leve. */
function wav(seconds: number, sampleRate = 8000): Uint8Array {
  const data = Math.round(seconds * sampleRate) * 4;
  const out = Buffer.alloc(44 + data);
  out.write("RIFF", 0); out.writeUInt32LE(36 + data, 4); out.write("WAVEfmt ", 8); out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22); out.writeUInt32LE(sampleRate, 24); out.writeUInt32LE(sampleRate * 4, 28);
  out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(data, 40);
  for (let i = 0; i < data; i += 2) out.writeInt16LE((i * 37) % 20000, 44 + i);
  return new Uint8Array(out);
}

let dir: string;
let lines: string[];
const log = (line: string) => void lines.push(line);
const now = () => new Date("2026-12-22T15:04:05Z");
const options = (seconds: number, extra: Partial<LyriaOptions> = {}): LyriaOptions => {
  const file = join(dir, "mix.wav");
  writeFileSync(file, wav(seconds));
  return { file, request: "deixa o teclado com som de piano", confirmed: true, repeat: false, wavOutput: false, model: "lyria-4", ...extra };
};
const reply = {
  id: "int-1", status: "completed",
  steps: [{ type: "model_output", content: [{ type: "text", text: "Plano da música" }, { type: "audio", data: Buffer.from("som").toString("base64"), mime_type: "audio/mpeg" }] }],
};
function fakeClient(create = vi.fn(async (..._args: unknown[]): Promise<unknown> => reply)) {
  const upload = vi.fn(async () => ({ name: "files/a", state: "PROCESSING" }));
  const get = vi.fn(async () => ({ name: "files/a", state: "ACTIVE", uri: "https://exemplo/files/a" }));
  return { create, upload, get, client: { interactions: { create }, files: { upload, get } } as unknown as LyriaClient };
}

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "lyria-")); lines = []; });

describe("trava de custo do Lyria", () => {
  it("sem --confirmo-custo mostra o preço e não cria cliente nem envia nada", async () => {
    const createClient = vi.fn();
    expect(await finishWithLyria(options(60, { confirmed: false }), { createClient, log })).toBeNull();
    expect(createClient).not.toHaveBeenCalled();
    expect(lines[0]).toContain("US$ 0,10");
    expect(lines.at(-1)).toContain("--confirmo-custo");
    expect(readdirSync(dir)).toEqual(["mix.wav"]);
  });
  it("mostra o preço antes de chamar, e chama uma vez, sem novas tentativas nem continuação", async () => {
    const { client, create } = fakeClient();
    create.mockImplementation(async () => { expect(lines[0]).toContain("US$ 0,10"); return reply; });
    const out = await finishWithLyria(options(60), { createClient: () => client, log, now });
    expect(create).toHaveBeenCalledTimes(1);
    const [params, request] = create.mock.calls[0] as [Record<string, unknown>, unknown];
    expect(params).toMatchObject({ model: "lyria-4", automatic_continuation: false });
    expect(params.input).toMatchObject([{ type: "text" }, { type: "audio", mime_type: "audio/wav" }]);
    expect(JSON.stringify(params.input)).toContain("deixa o teclado com som de piano");
    expect(params).not.toHaveProperty("response_format");
    expect(request).toEqual({ timeout_ms: 300_000, retries: { strategy: "none" } });
    expect(out!.audioFiles).toEqual([join(dir, "mix-lyria-20261222-150405.mp3")]);
    expect(readFileSync(out!.audioFiles[0]!, "utf8")).toBe("som");
    expect(readFileSync(out!.textFile, "utf8")).toMatch(/int-1[\s\S]*Plano da música/);
  });
  it("não tenta de novo quando a geração falha", async () => {
    const { client, create } = fakeClient(vi.fn(async () => { throw new Error("503 indisponível"); }));
    await expect(finishWithLyria(options(60), { createClient: () => client, log })).rejects.toThrow(/503 indisponível[\s\S]*Não tentei de novo/);
    expect(create).toHaveBeenCalledTimes(1);
  });
  it("com o SDK de verdade e a rede trocada, um 503 gera um único envio para v1beta", async () => {
    const sent: string[] = [];
    const fetch = async (input: string | URL | Request) => {
      sent.push(input instanceof Request ? input.url : String(input));
      return new Response(JSON.stringify({ error: { message: "ocupado" } }), { status: 503, headers: { "content-type": "application/json" } });
    };
    const client = new GoogleGenAI({ apiKey: "chave-de-teste", httpOptions: { apiVersion: "v1beta", fetch: fetch as typeof globalThis.fetch } });
    await expect(finishWithLyria(options(60), { createClient: () => client, log })).rejects.toThrow(/Não tentei de novo/);
    expect(sent).toHaveLength(1);
    expect(new URL(sent[0]!).pathname).toBe("/v1beta/interactions");
  });
  it("com o SDK de verdade, lê o áudio e o texto da resposta", async () => {
    const fetch = async () => new Response(JSON.stringify({ ...reply, created: "2026-12-22T15:04:05Z", updated: "2026-12-22T15:04:05Z", model: "lyria-4", object: "interaction" }), { status: 200, headers: { "content-type": "application/json" } });
    const client = new GoogleGenAI({ apiKey: "chave-de-teste", httpOptions: { apiVersion: "v1beta", fetch: fetch as typeof globalThis.fetch } });
    const out = await finishWithLyria(options(60, { wavOutput: true }), { createClient: () => client, log, now });
    expect(out!.audioFiles).toHaveLength(1);
  });
  it("avisa quando a resposta vem sem áudio", async () => {
    const { client } = fakeClient(vi.fn(async () => ({ id: "int-2", status: "failed", steps: [{ type: "model_output", content: [{ type: "text", text: "recusado" }] }] })));
    const out = await finishWithLyria(options(60), { createClient: () => client, log, now });
    expect(out!.audioFiles).toEqual([]);
    expect(lines.at(-1)).toContain("sem áudio");
    expect(readFileSync(out!.textFile, "utf8")).toContain("recusado");
  });
  it("manda arquivos grandes pela Files API", async () => {
    const { client, create, upload, get } = fakeClient();
    const file = options(1);
    writeFileSync(file.file, wav(80, 48_000));
    await finishWithLyria(file, { createClient: () => client, log, sleep: async () => {} });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(1);
    expect((create.mock.calls[0]![0] as { input: unknown[] }).input[1]).toEqual({ type: "audio", uri: "https://exemplo/files/a", mime_type: "audio/wav" });
  });
});

describe("tamanho do arquivo", () => {
  it("explica como resolver um arquivo curto ou longo, antes de qualquer envio", async () => {
    const createClient = vi.fn();
    await expect(finishWithLyria(options(8), { createClient, log })).rejects.toThrow(/8 s[\s\S]*45 s[\s\S]*--repetir/);
    await expect(finishWithLyria(options(301), { createClient, log })).rejects.toThrow(/5 minutos/);
    await expect(finishWithLyria(options(60, { request: " " }), { createClient, log })).rejects.toThrow(/faltou dizer/);
    expect(createClient).not.toHaveBeenCalled();
  });
  it("repete o loop com --repetir e envia o arquivo maior", async () => {
    const { client, create } = fakeClient();
    await finishWithLyria(options(8.5, { repeat: true }), { createClient: () => client, log });
    const sent = (create.mock.calls[0]![0] as { input: [unknown, { data: string }] }).input[1].data;
    expect(readWavInfo(new Uint8Array(Buffer.from(sent, "base64")))).toMatchObject({ durationSec: 51, channels: 2 });
    expect(lines.join("\n")).toContain("6 repetições");
  });
});

describe("wav", () => {
  it("repete sem emenda e mantém o formato", () => {
    const one = wav(1);
    const info = readWavInfo(one);
    const three = repeatWav(one, 2.5);
    expect(three.times).toBe(3);
    expect(readWavInfo(three.bytes)).toMatchObject({ sampleRate: 8000, channels: 2, bitsPerSample: 16, durationSec: 3 });
    const data = (bytes: Uint8Array, i: number) => Buffer.from(bytes.subarray(44 + i * info.dataBytes, 44 + (i + 1) * info.dataBytes));
    for (const i of [0, 1, 2]) expect(data(three.bytes, i).equals(data(one, 0))).toBe(true);
  });
  it("recusa o que não é WAV e o que não tem áudio", () => {
    expect(() => readWavInfo(new Uint8Array(100))).toThrow(/não é um WAV/);
    expect(() => readWavInfo(new Uint8Array())).toThrow(/não é um WAV/);
    expect(() => readWavInfo(wav(1).subarray(0, 36))).toThrow(/sem áudio/);
    expect(() => repeatWav(wav(0), 45)).toThrow(/vazio/);
  });
  it("aceita blocos extras e cabeçalho com tamanho errado", () => {
    const base = Buffer.from(wav(1));
    const extra = Buffer.concat([base.subarray(0, 36), Buffer.from("LIST\x03\x00\x00\x00abc\x00", "latin1"), base.subarray(36)]);
    expect(readWavInfo(new Uint8Array(extra)).durationSec).toBe(1);
    base.writeUInt32LE(0xffffffff, 40);
    expect(readWavInfo(new Uint8Array(base)).durationSec).toBe(1);
  });
});
