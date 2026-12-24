import { createServer, type IncomingMessage } from "node:http";
import {
  applyCommand, commit, emptySong, isSongCommand, OpenRequestSchema, parseCommand, redo, startHistory, TurnRequestSchema, undo,
  type ActionResult, type BrainKind, type Capture, type SongView, type TurnResponse,
} from "@songdev/core";

/**
 * API de mentira, só para testar a tela sem servidor nem Helium.
 * Entende meia dúzia de frases. Uso: node --import tsx test/e2e/fake-api.ts <porta>
 */
let history = startHistory(emptySong());
/** Como no servidor de verdade: começa no relógio, para continuar crescendo depois de reiniciar. */
let revision = Date.now();
let parts = 0;
const recorded = new Map<string, number>();
/** Quanto durou cada fala recebida. */
let heardSeconds: number[] = [];
let failNext = false;
let unsaved = false;
let turnDelayMs = 0;
let brain: BrainKind = "helium";

interface Call { tool: string; args: unknown }

const view = (): SongView => ({
  song: history.present, revision, canUndo: history.past.length > 0, canRedo: history.future.length > 0, ...(unsaved ? { unsaved: true as const } : {}),
});

function run(calls: Call[], capture?: Capture): TurnResponse | { status: number; error: string } {
  const actions: ActionResult[] = [];
  let song = history.present;
  let transport: Pick<TurnResponse, "transport" | "section" | "repeat"> = {};
  let question: string | undefined;
  let needsCapture: TurnResponse["needsCapture"];
  const before = history;
  for (const { tool, args } of calls) {
    const parsed = parseCommand(tool, args);
    if (!parsed.ok) return { status: 400, error: parsed.error };
    const { command } = parsed;
    if (isSongCommand(command)) {
      const result = applyCommand(song, command, { capture, newId: () => `parte-${++parts}` });
      if (!result.ok) return { status: 422, error: result.error };
      song = result.song;
      actions.push({ tool, args, ok: true, message: result.message });
    } else if (command.tool === "history") {
      const moved = command.args.action === "undo" ? undo(history) : redo(history);
      if (!moved) return { status: 422, error: "não há nada para desfazer" };
      history = moved;
      song = moved.present;
      actions.push({ tool, args, ok: true, message: command.args.action === "undo" ? "Desfiz." : "Refiz." });
    } else if (command.tool === "transport") {
      const { action, section_id: section, repeat } = command.args;
      transport = { ...(action && { transport: action }), ...(section !== undefined && { section }), ...(repeat !== undefined && { repeat }) };
    }
    else { question = command.args.question; needsCapture = command.args.needs_capture; }
  }
  history = commit(history, song);
  if (history !== before) revision++;
  return {
    ...view(), actions,
    say: actions.map((a) => a.message).join(" ") || question || "Certo.", brain, latencyMs: 12,
    ...transport, ...(question ? { question } : {}), ...(needsCapture ? { needsCapture } : {}),
  };
}

function understand(text: string, capture?: Capture): Call[] {
  const bpm = /(?:andamento|bpm)\D*(\d{2,3})/i.exec(text)?.[1];
  if (bpm) return [{ tool: "set_song", args: { bpm: Number(bpm) } }];
  // "Coloca um coral angelical só no refrão" e "repete o refrão".
  const chorus = history.present.sections?.filter((s) => s.name === "Refrão").map((s) => s.id);
  if (chorus && /repete/i.test(text)) return [{ tool: "transport", args: { action: "play", section_id: chorus[0], repeat: true } }];
  if (chorus && /coral/i.test(text)) return [{ tool: "add_part", args: { name: "coral", instrument: "voices", events_from: "written", sections: chorus, notes: ["A3", "C4", "E4", "A4"].map((pitch) => ({ pitch, startBeat: 0, beats: 16, velocity: 0.8 })) } }];
  if (/desfaz/i.test(text)) return [{ tool: "history", args: { action: "undo" } }];
  const has = Boolean(capture && capture.notes.length + capture.hits.length > 0);
  if (/assim/i.test(text) && !has) return [{ tool: "ask_user", args: { question: "Mostra como você quer.", needs_capture: /bateria|batida/i.test(text) ? "beat" : "melody" } }];
  if (/bateria/i.test(text)) {
    const hits = Array.from({ length: 32 }, (_, i) => ({ drum: "hihat_closed", startBeat: i / 2, velocity: i % 2 ? 0.8 : 0.55 }))
      .concat(Array.from({ length: 16 }, (_, i) => ({ drum: "kick", startBeat: i, velocity: 0.9 })))
      .concat(Array.from({ length: 8 }, (_, i) => ({ drum: "snare", startBeat: i * 2 + 1, velocity: 0.85 })));
    return [{ tool: "add_part", args: { name: "bateria de disco", instrument: "drum_kit", events_from: has ? "captured" : "written", hits } }];
  }
  if (/baixo/i.test(text)) {
    const notes = ["A1", "A2", "F1", "F2", "C2", "C3", "G1", "G2"].flatMap((pitch, i) => [0, 1].map((k) => ({ pitch, startBeat: i * 2 + k, beats: 0.5, velocity: 0.85 })));
    return [{ tool: "add_part", args: { name: "baixo", instrument: "bass_synth", events_from: has ? "captured" : "written", notes } }];
  }
  const instrument = /cordas/i.test(text) ? "strings" : /[oó]rg[aã]o/i.test(text) ? "organ" : "electric_piano";
  const chords = [["A3", "C4", "E4"], ["F3", "A3", "C4"], ["C4", "E4", "G4"], ["G3", "B3", "D4"]];
  const notes = chords.flatMap((chord, bar) => chord.map((pitch) => ({ pitch, startBeat: bar * 4, beats: 4, velocity: 0.75 })));
  return [{ tool: "add_part", args: { name: /base/i.test(text) ? "teclado base" : "teclado", instrument, events_from: has ? "captured" : "written", notes, pattern: has ? "as_is" : "arpeggio_updown" } }];
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString() || "{}") as Record<string, unknown>;
}

async function route(request: IncomingMessage): Promise<{ status?: number; json: unknown }> {
  const url = `${request.method} ${request.url}`;
  if (url === "GET /api/health") return { json: { ok: true, brain, model: brain === "helium" ? "de-mentira" : null } };
  if (url === "GET /api/song") return { json: view() };
  if (url === "GET /api/samples") return { json: { recorded: [...recorded.keys()] } };
  const data = await body(request);
  if (url === "POST /api/samples") {
    recorded.set(String(data.id), Buffer.from(String(data.wavBase64), "base64").length);
    return { json: { recorded: [...recorded.keys()] } };
  }
  // Só para os testes: zera tudo, faz o próximo pedido falhar ou atrasa as conversas.
  if (url === "POST /api/_teste") {
    if (data.reset) { heardSeconds = []; history = startHistory(emptySong()); revision++; parts = 0; recorded.clear(); }
    failNext = Boolean(data.failNext);
    unsaved = Boolean(data.unsaved);
    turnDelayMs = Number(data.turnDelayMs ?? 0);
    brain = data.keyless ? "offline" : "helium";
    return { json: { heardSeconds } };
  }
  if (failNext) { failNext = false; return { status: 502, json: { error: "O Helium não respondeu. A música continua como estava." } }; }
  if (url === "POST /api/open") {
    const open = OpenRequestSchema.safeParse(data);
    if (!open.success) return { status: 400, json: { error: open.error.message } };
    history = commit(history, open.data.song);
    revision++;
    return { json: view() };
  }
  let result: ReturnType<typeof run>;
  if (url === "POST /api/command") result = run([{ tool: String(data.tool), args: data.args }], data.capture as Capture | undefined);
  else if (url === "POST /api/turn") {
    const turn = TurnRequestSchema.safeParse(data);
    if (!turn.success) return { status: 400, json: { error: turn.error.message } };
    const { text, audio, capture } = turn.data;
    // 16 mil amostras de 2 bytes por segundo, depois do cabeçalho.
    if (audio) heardSeconds.push((Buffer.from(audio.base64, "base64").length - 44) / 32_000);
    const reply = run(understand(text ?? (capture ? "teclado base" : "teclado assim"), capture), capture);
    // A música já mudou; só a resposta demora, como em uma rede lenta.
    await new Promise((done) => setTimeout(done, turnDelayMs));
    result = reply;
  } else return { status: 404, json: { error: "rota desconhecida" } };
  return "error" in result ? { status: result.status, json: { error: result.error } } : { json: result };
}

const port = Number(process.argv[2] ?? 8787);
createServer((request, response) => {
  route(request).catch((error: unknown) => ({ status: 500, json: { error: String(error) } })).then(({ status = 200, json }: { status?: number; json: unknown }) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(json));
  });
}).listen(port, "127.0.0.1", () => console.log(`API de teste em http://127.0.0.1:${port}`));
