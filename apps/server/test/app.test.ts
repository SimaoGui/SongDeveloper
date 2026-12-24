import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import type { ApiError, Song, TurnResponse } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { BrainError, createApp, createLog, OfflineBrain, privateHost, SongStore, type Brain, type BrainInput } from "../src/index.ts";
import { bass, breakDisk, call, context, fakeBrain, openStore, sung, temporaryDir } from "./helpers.ts";

const KEY = "AIzaSyTESTE-chave_que-nao_existe_0123456";

async function setup(brain: Brain = new OfflineBrain(), webDist?: string, privateHost?: string) {
  const samplesDir = join(await temporaryDir(), "samples");
  const logs: string[] = [];
  const store = await openStore();
  const app = createApp({ brain, store, samplesDir, log: createLog([KEY], (m) => logs.push(m)), ...(webDist && { webDist }), ...(privateHost && { privateHost }) });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { app, store, samplesDir, logs, post };
}
const error = async (res: Response) => ((await res.json()) as ApiError).error;

describe("rotas", () => {
  it("GET /api/health e GET /api/song", async () => {
    const offline = await setup();
    expect(await (await offline.app.request("/api/health")).json()).toEqual({ ok: true, brain: "offline", model: null });
    expect(await (await offline.app.request("/api/song")).json()).toEqual({ song: offline.store.song, canUndo: false, canRedo: false, revision: expect.any(Number) });
    const helium = await setup(fakeBrain());
    expect(await (await helium.app.request("/api/health")).json()).toEqual({ ok: true, brain: "helium", model: "falso" });
  });

  it("POST /api/turn entrega texto, áudio, canto e contexto ao cérebro", async () => {
    const brain = fakeBrain({ calls: [bass()] });
    const { post, store } = await setup(brain);
    const audio = { mimeType: "audio/wav", base64: "UklGRg==" };
    const res = await post("/api/turn", { text: "  um baixo  ", audio, capture: sung, context: { playing: true, positionBeat: 3.5, selectedPartId: "x" } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as TurnResponse;
    expect(body).toMatchObject({ song: { parts: [{ id: "baixo" }] }, canUndo: true, canRedo: false, brain: "helium", actions: [{ tool: "add_part", ok: true }] });
    expect(body.song).toEqual(store.song);
    expect(brain.inputs[0]).toMatchObject({ text: "um baixo", audio, capture: sung, context: { playing: true, positionBeat: 3.5, selectedPartId: "x" } });
  });

  it("POST /api/command muda, desfaz e recusa", async () => {
    const { post, store } = await setup();
    expect(await (await post("/api/command", call("set_song", { bpm: 128 }))).json()).toMatchObject({ song: { bpm: 128 }, canUndo: true, say: "Mudei: andamento em 128 BPM." });
    expect(await (await post("/api/command", call("transport", { action: "play" }))).json()).toMatchObject({ transport: "play", song: { bpm: 128 } });
    expect(await (await post("/api/command", call("history", { action: "undo" }))).json()).toMatchObject({ song: { bpm: 110 }, canRedo: true });
    const capture = { notes: [{ pitch: "A3", startBeat: 0, beats: 1, velocity: 0.8, sungHz: 221 }], hits: [] };
    const sung = await post("/api/command", { ...call("add_part", { name: "teclado", instrument: "electric_piano", events_from: "captured" }), capture });
    expect(await sung.json()).toMatchObject({ song: { parts: [{ name: "teclado", source: "canto", notes: [{ pitch: "A3", sungHz: 221 }] }] } });
    const before = store.song;
    const invalid = await post("/api/command", call("set_song", { bpm: 5000 }));
    expect([invalid.status, await error(invalid)]).toEqual([400, "O andamento precisa ficar entre 50 e 220 BPM."]);
    expect((await post("/api/command", call("toString", {}))).status).toBe(400);
    const missing = await post("/api/command", call("remove_part", { part_id: "x" }));
    expect([missing.status, await error(missing)]).toEqual([422, 'Não achei a parte "x".']);
    expect(store.song).toBe(before);
  });

  it("POST /api/open troca a música, deixa desfazer e recusa o que não é música", async () => {
    const { post, store } = await setup();
    await post("/api/command", call("add_part", bass().args as Record<string, unknown>));
    const saved = store.song;
    await post("/api/command", call("set_song", { bpm: 140 }));
    const opened = await post("/api/open", { song: saved });
    expect(await opened.json()).toMatchObject({ song: JSON.parse(JSON.stringify(saved)) as Song, canUndo: true });
    expect(await (await post("/api/command", call("history", { action: "undo" }))).json()).toMatchObject({ song: { bpm: 140 } });
    const before = store.song;
    expect((await post("/api/open", { song: { ...saved, bpm: 9000 } })).status).toBe(400);
    expect((await post("/api/open", { song: { ...saved, parts: [saved.parts[0], saved.parts[0]] } })).status).toBe(400);
    expect((await post("/api/open", {})).status).toBe(400);
    expect(store.song).toBe(before);
  });

  it("GET e POST /api/samples guardam WAV de verdade e nada fora da pasta", async () => {
    const { app, post, samplesDir } = await setup();
    expect(await (await app.request("/api/samples")).json()).toEqual({ recorded: [] });
    const wav = Buffer.concat([Buffer.from("RIFF\x24\0\0\0WAVEfmt ", "latin1"), Buffer.alloc(40, 7)]);
    const res = await post("/api/samples", { id: "melodia-01", wavBase64: wav.toString("base64") });
    expect(await res.json()).toEqual({ recorded: ["melodia-01"] });
    expect(await readFile(join(samplesDir, "melodia-01.wav"))).toEqual(wav);
    await writeFile(join(samplesDir, "segredo.wav"), "x");
    expect(await (await app.request("/api/samples")).json()).toEqual({ recorded: ["melodia-01"] });
    for (const id of ["../fora", "melodia-../../x", "melodia-01.wav", "outra-01", "melodia-"]) {
      expect((await post("/api/samples", { id, wavBase64: wav.toString("base64") })).status).toBe(400);
    }
    for (const wavBase64 of [Buffer.from("isto não é um wav, só texto comum bem comprido").toString("base64"), "***", "UklGRg=="]) {
      const bad = await post("/api/samples", { id: "melodia-02", wavBase64 });
      expect([bad.status, await error(bad)]).toEqual([400, "A gravação não é um arquivo WAV válido."]);
    }
  });

  it("responde 404 em JSON para rota desconhecida", async () => {
    const { app } = await setup();
    const res = await app.request("/api/nada");
    expect([res.status, await error(res)]).toEqual([404, "Esse endereço não existe na API."]);
  });
});

describe("entrada inválida", () => {
  it("explica o problema em português e não chama o cérebro", async () => {
    const brain = fakeBrain();
    const { post, app } = await setup(brain);
    const cases: [unknown, RegExp][] = [
      ["{quebrado", /não é um JSON válido/],
      [{ context }, /envie texto ou áudio/],
      [{ text: "   ", context }, /\(text\)/],
      [{ text: "oi" }, /\(context\)/],
      [{ text: "oi", context: { playing: "sim", positionBeat: 0 } }, /\(context\.playing\)/],
      [{ audio: { mimeType: "video/mp4", base64: "AA==" }, context }, /\(audio\.mimeType\)/],
      [{ text: "oi", context, capture: { notes: [{ pitch: "H9", startBeat: 0, beats: 1 }], hits: [] } }, /altura inválida/],
    ];
    for (const [body, message] of cases) {
      const res = await post("/api/turn", body);
      expect(res.status).toBe(400);
      const text = await error(res);
      expect(text).toMatch(message);
      expect(text).not.toMatch(/expected|received|Invalid/);
    }
    expect((await app.request("/api/turn", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}" })).status).toBe(415);
    expect((await app.request("/api/turn", { method: "POST" })).status).toBe(415);
    expect(brain.inputs).toHaveLength(0);
  });

  it("limita o tamanho, com e sem content-length", async () => {
    const { post, app } = await setup(fakeBrain({ text: "ok" }));
    expect((await post("/api/turn", { audio: { mimeType: "audio/wav", base64: "A".repeat(14_000_000) }, context })).status).toBe(200);
    const huge = await post("/api/turn", { audio: { mimeType: "audio/wav", base64: "A".repeat(16_000_000) }, context }, { "Content-Length": "16000100" });
    expect([huge.status, await error(huge)]).toEqual([413, "O pedido ficou grande demais. Grave um trecho mais curto."]);
    const chunks = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1024 * 1024)); } });
    const streamed = await app.request("/api/command", { method: "POST", headers: { "Content-Type": "application/json" }, body: chunks, duplex: "half" } as RequestInit);
    expect(streamed.status).toBe(413);
  });
});

describe("outros sites abertos no navegador", () => {
  it("só aceita Host local", async () => {
    const { app } = await setup();
    const get = (host: string) => app.request("/api/song", { headers: { Host: host } });
    for (const host of ["localhost:8787", "127.0.0.1:8787", "127.0.0.1", "localhost:5173"]) expect((await get(host)).status).toBe(200);
    for (const host of ["site.com", "site.com:8787", "127.0.0.1.site.com", "localhost.site.com", "192.168.0.5:8787", "", "a@b"]) expect((await get(host)).status).toBe(403);
    expect((await app.request("http://site.com/api/song")).status).toBe(403);
  });

  it("só aceita Origin local e nunca libera qualquer origem", async () => {
    const { app, post, store } = await setup();
    for (const Origin of ["http://localhost:5173", "http://127.0.0.1:4173"]) {
      const res = await post("/api/command", call("set_song", { bpm: 100 }), { Origin });
      expect([res.status, res.headers.get("access-control-allow-origin")]).toEqual([200, Origin]);
    }
    const before = store.song;
    for (const Origin of ["https://site.com", "null", "http://localhost.site.com", "http://127.0.0.1.nip.io:5173", "file://", "chrome-extension://abc"]) {
      const res = await post("/api/command", call("set_song", { bpm: 200 }), { Origin });
      expect([res.status, res.headers.get("access-control-allow-origin")]).toEqual([403, null]);
      const preflight = await app.request("/api/command", { method: "OPTIONS", headers: { Origin, "Access-Control-Request-Method": "POST" } });
      expect(preflight.status).toBe(403);
    }
    expect(store.song).toBe(before);
    expect((await app.request("/api/song")).headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("celular pelo endereço privado", () => {
  const HOST = "meu-pc.exemplo.ts.net";

  it("aceita só o endereço configurado, e nada dele sem configuração", async () => {
    const phone = await setup(undefined, undefined, HOST);
    const send = (app: typeof phone, Host: string, Origin: string, more = {}) => app.post("/api/command", call("set_song", { bpm: 100 }), { Host, Origin, ...more });
    const res = await send(phone, HOST, `https://${HOST}`);
    expect([res.status, res.headers.get("access-control-allow-origin")]).toEqual([200, `https://${HOST}`]);
    expect((await send(phone, "127.0.0.1:8787", "http://127.0.0.1:5173")).status).toBe(200);
    for (const other of ["outro-pc.exemplo.ts.net", "meu-pc.outra.ts.net", "exemplo.ts.net", `${HOST}.site.com`, `x.${HOST}`, "site.com"]) {
      expect((await send(phone, other, `https://${HOST}`)).status).toBe(403);
      expect((await send(phone, HOST, `https://${other}`)).status).toBe(403);
    }
    expect((await send(await setup(), HOST, `https://${HOST}`)).status).toBe(403);
  });

  it("recusa o que o Tailscale marca como vindo da internet aberta", async () => {
    const { app } = await setup(undefined, undefined, HOST);
    const get = (headers: Record<string, string>) => app.request("/api/song", { headers: { Host: HOST, ...headers } });
    expect((await get({})).status).toBe(200);
    expect((await get({ "Tailscale-Funnel-Request": "?1" })).status).toBe(403);
  });

  it("lê o endereço como a pessoa copia e recusa o que não é do Tailscale", () => {
    const read = (SONGDEV_PRIVATE_HOST?: string) => privateHost({ SONGDEV_PRIVATE_HOST });
    for (const empty of [undefined, "", "  "]) expect(read(empty)).toBeUndefined();
    for (const typed of [HOST, ` https://${HOST}/ `, `https://${HOST}/#/gravacoes`, "Meu-PC.exemplo.ts.net", `${HOST}:443`]) expect(read(typed)).toBe(HOST);
    for (const wrong of ["*", "ts.net", ".ts.net", "exemplo.ts.net", "site.com", `${HOST}.site.com`, `https://site.com/${HOST}`, `${HOST}@site.com`, "192.168.0.5", "meu pc"]) {
      expect(() => read(wrong)).toThrow(/^SONGDEV_PRIVATE_HOST precisa ser o endereço que o Tailscale mostra/);
    }
  });
});

describe("página que desiste ou disco que falha", () => {
  it("cancela a IA e não muda a música quando a conexão cai no meio", async () => {
    let seen: AbortSignal | undefined;
    const waits = (input: BrainInput) => new Promise<{ calls: ReturnType<typeof bass>[] }>((done) => {
      seen = input.signal;
      seen!.addEventListener("abort", () => done({ calls: [bass()] }));
    });
    const { app, store, logs } = await setup(fakeBrain(waits));
    const before = store.song;
    const server = await new Promise<ReturnType<typeof serve>>((ready) => { const s = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, () => ready(s)); });
    try {
      const { port } = server.address() as { port: number };
      const leaving = fetch(`http://127.0.0.1:${port}/api/turn`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "um baixo", context }), signal: AbortSignal.timeout(100),
      });
      await expect(leaving).rejects.toThrow();
      await expect.poll(() => seen?.aborted).toBe(true);
      await new Promise((r) => setTimeout(r, 20));
      expect(store.song).toBe(before);
      expect(logs).toEqual([]);
    } finally {
      server.close();
    }
  });

  it("GET /api/song e os comandos dizem que a última versão não foi salva", async () => {
    const dir = await temporaryDir();
    const store = await SongStore.open({ dir, log: () => {} });
    const app = createApp({ brain: new OfflineBrain(), store, samplesDir: dir, log: () => {} });
    const change = async (bpm: number) => (await app.request("/api/command", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(call("set_song", { bpm })) })).json();
    const fixDisk = await breakDisk(dir);
    expect(await change(90)).toMatchObject({ song: { bpm: 90 }, unsaved: true });
    expect(await (await app.request("/api/song")).json()).toMatchObject({ song: { bpm: 90 }, unsaved: true });
    await fixDisk();
    expect(await change(91)).not.toHaveProperty("unsaved");
    expect(await (await app.request("/api/song")).json()).not.toHaveProperty("unsaved");
  });
});

describe("erros internos", () => {
  it("repassa o erro amigável da IA com o status certo", async () => {
    const wrong = { calls: [call("mix_part", { part_id: "x", muted: true })] };
    const fails = (): never => { throw new BrainError("O Helium demorou demais.", 504, `motivo técnico, chave ${KEY}`); };
    const { post, store, logs } = await setup(fakeBrain(fails, wrong, fails));
    const res = await post("/api/turn", { text: "oi", context });
    expect([res.status, await error(res)]).toEqual([504, "O Helium demorou demais."]);
    await post("/api/turn", { text: "oi", context });
    // A tela manda olhar esta janela: o motivo precisa estar aqui também quando é a segunda tentativa que falha.
    expect(logs).toHaveLength(2);
    for (const line of logs) expect(line).toContain("504: motivo técnico, chave [chave]");
    expect(store.view().canUndo).toBe(false);
  });

  it("não vaza chave nem áudio na resposta ou no registro", async () => {
    const audio = "QUJD".repeat(500);
    const { post, logs, store } = await setup(fakeBrain(() => { throw new Error(`falhou com ${KEY} e ${audio}`); }));
    const before = store.song;
    const res = await post("/api/turn", { audio: { mimeType: "audio/wav", base64: audio }, context });
    const body = await res.text();
    expect(res.status).toBe(500);
    expect(JSON.parse(body)).toEqual({ error: "Algo deu errado no servidor. A música continua como estava." });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("falhou com [chave] e [dados]");
    expect(body + logs.join()).not.toMatch(/AIza|QUJDQUJD/);
    expect(store.song).toBe(before);
  });
});

describe("tela compilada", () => {
  it("serve os arquivos sem sair da pasta e sem esconder a API", async () => {
    const root = await temporaryDir();
    const dist = join(root, "dist");
    await mkdir(join(dist, "assets"), { recursive: true });
    await writeFile(join(dist, "index.html"), "<h1>tela</h1>");
    await writeFile(join(dist, "assets/app.js"), "app()");
    await writeFile(join(root, "segredo.txt"), "segredo");
    const { app } = await setup(new OfflineBrain(), dist);
    const text = async (path: string) => { const r = await app.request(path); return [r.status, await r.text()]; };
    expect(await text("/")).toEqual([200, "<h1>tela</h1>"]);
    expect(await text("/assets/app.js")).toEqual([200, "app()"]);
    expect(await text("/gravar")).toEqual([200, "<h1>tela</h1>"]);
    expect((await text("/assets/nada.js"))[0]).toBe(404);
    expect((await app.request("/api/nada")).status).toBe(404);
    for (const path of ["/../segredo.txt", "/..%2fsegredo.txt", "/%2e%2e/segredo.txt", "/assets/..%2f..%2fsegredo.txt", "/..%5csegredo.txt", "//segredo.txt"]) {
      expect((await text(path))[1]).not.toBe("segredo");
    }
    expect((await app.request("/", { headers: { Host: "site.com" } })).status).toBe(403);
  });

  it("sem tela compilada, explica o que fazer", async () => {
    const { app } = await setup();
    const res = await app.request("/");
    expect([res.status, await res.text()]).toEqual([404, expect.stringContaining("npm run dev")]);
  });
});
