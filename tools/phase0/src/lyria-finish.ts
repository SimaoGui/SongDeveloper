import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { GoogleGenAI } from "@google/genai";
import { isMain, loadEnv, runCli } from "./env.ts";
import { readWavInfo, repeatWav } from "./wav.ts";

/** Prova do acabamento: manda uma mix instrumental ao Lyria 4 e guarda o que voltar. Cada geração é paga. */

export const PRICE_USD = 0.1;
export const DURATION_SEC = { min: 45, max: 300 } as const;
const TIMEOUT_MS = 300_000;
/** Acima disso o WAV vai pela Files API: em base64 ele ficaria perto do limite de um pedido comum. */
const INLINE_MAX_BYTES = 14_000_000;

/** Só o que é usado do SDK, para o teste trocar por um cliente falso. */
export type LyriaClient = Pick<GoogleGenAI, "interactions" | "files">;

export interface LyriaOptions { file: string; request: string; confirmed: boolean; repeat: boolean; wavOutput: boolean; model: string }
export interface LyriaDeps {
  createClient: () => LyriaClient | Promise<LyriaClient>;
  log: (line: string) => void;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}
export interface LyriaOutput { audioFiles: string[]; textFile: string; elapsedMs: number }

const USAGE = `Uso: npx tsx tools/phase0/src/lyria-finish.ts mix.wav "deixa o teclado com som de piano de verdade" --confirmo-custo
  --confirmo-custo  obrigatório: cada geração custa US$ 0,10 e não há camada gratuita
  --repetir         repete um WAV curto até passar de ${DURATION_SEC.min} segundos
  --wav             pede a resposta em WAV (o padrão é MP3)
  --modelo nome     usa outro modelo no lugar de LYRIA_MODEL`;

const seconds = (value: number): string => `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`;
const EXTENSIONS: Record<string, string> = { "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg", "audio/flac": "flac" };

export const buildPrompt = (request: string): string =>
  `Edit the attached instrumental track. Keep the same tempo, key, melody, chords and structure, and do not add vocals. The request may be in Brazilian Portuguese.\nRequest: ${request}`;

function prepareAudio(file: string, repeat: boolean, log: (line: string) => void): { bytes: Uint8Array; durationSec: number } {
  const bytes = new Uint8Array(readFileSync(file));
  const { durationSec } = readWavInfo(bytes);
  if (durationSec > DURATION_SEC.max) throw new Error(`o arquivo tem ${seconds(durationSec)} e o limite é de 5 minutos. Corte a música ou exporte menos repetições do loop.`);
  if (durationSec >= DURATION_SEC.min) return { bytes, durationSec };
  if (!repeat) {
    throw new Error(
      `o arquivo tem ${seconds(durationSec)} e precisa de pelo menos ${DURATION_SEC.min} s. ` +
      `Exporte a música com mais voltas do loop, ou use --repetir para eu repetir este WAV até dar o tempo. ` +
      `Para a emenda não aparecer, o arquivo deve terminar exatamente no fim do loop.`,
    );
  }
  const repeated = repeatWav(bytes, DURATION_SEC.min);
  log(`O WAV tem ${seconds(durationSec)}: vou enviar ${repeated.times} repetições, ${seconds(repeated.durationSec)} no total.`);
  return repeated;
}

async function audioContent(client: LyriaClient, bytes: Uint8Array, log: (line: string) => void, sleep: (ms: number) => Promise<void>) {
  if (bytes.length <= INLINE_MAX_BYTES) return { type: "audio" as const, data: Buffer.from(bytes).toString("base64"), mime_type: "audio/wav" };
  log("Arquivo grande: enviando pela Files API antes de gerar (esse envio não é cobrado)…");
  let file = await client.files.upload({ file: new Blob([Buffer.from(bytes)], { type: "audio/wav" }), config: { mimeType: "audio/wav" } });
  for (let i = 0; file.state === "PROCESSING" && file.name && i < 30; i++) {
    await sleep(2000);
    file = await client.files.get({ name: file.name });
  }
  if (!file.uri || file.state === "FAILED" || file.state === "PROCESSING") throw new Error("o Google não terminou de receber o arquivo. Nada foi gerado nem cobrado.");
  return { type: "audio" as const, uri: file.uri, mime_type: "audio/wav" };
}

const stamp = (d: Date): string => d.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");

/** Faz no máximo uma geração. Qualquer falha termina aqui, sem repetir a chamada. */
export async function finishWithLyria(options: LyriaOptions, deps: LyriaDeps): Promise<LyriaOutput | null> {
  const { log, now = () => new Date(), sleep = (ms) => new Promise((done) => setTimeout(done, ms)) } = deps;
  log(`Preço: US$ ${PRICE_USD.toLocaleString("pt-BR", { minimumFractionDigits: 2 })} por geração no ${options.model}, sem camada gratuita.`);
  if (!options.request.trim()) throw new Error("faltou dizer o que mudar na música");
  const audio = prepareAudio(options.file, options.repeat, log);
  if (!options.confirmed) {
    log("Nada foi enviado. Para gerar e pagar, rode de novo com --confirmo-custo.");
    return null;
  }

  const client = await deps.createClient();
  const content = await audioContent(client, audio.bytes, log, sleep);
  const prompt = buildPrompt(options.request.trim());
  log("Gerando… pode levar alguns minutos (limite de 5).");
  const startedAt = performance.now();
  const interaction = await client.interactions.create(
    {
      model: options.model,
      input: [{ type: "text", text: prompt }, content],
      // Sem isto o SDK poderia emendar outra chamada, também cobrada, se a resposta viesse em pedaços.
      automatic_continuation: false,
      ...(options.wavOutput ? { response_format: { type: "audio" as const, mime_type: "audio/wav" } } : {}),
    },
    // O padrão do SDK é tentar de novo até 4 vezes, e cada tentativa pode ser cobrada.
    { timeout_ms: TIMEOUT_MS, retries: { strategy: "none" } },
  ).catch((error: unknown) => {
    const took = seconds((performance.now() - startedAt) / 1000);
    throw new Error(
      `a geração falhou depois de ${took}: ${error instanceof Error ? error.message : String(error)}\n` +
      "Não tentei de novo. Antes de repetir, confira no Google AI Studio se esta geração foi cobrada.",
    );
  });
  const elapsedMs = performance.now() - startedAt;

  const base = join(dirname(options.file), `${basename(options.file, extname(options.file))}-lyria-${stamp(now())}`);
  const audioFiles: string[] = [];
  const texts: string[] = [];
  for (const step of interaction.steps ?? []) {
    if (step.type !== "model_output") continue;
    for (const block of step.content ?? []) {
      if (block.type === "text") texts.push(block.text ?? "");
      if (block.type !== "audio") continue;
      if (!block.data) { texts.push(`Áudio disponível em: ${block.uri ?? "(sem endereço)"}`); continue; }
      const mime = (block.mime_type ?? "audio/mpeg").split(";")[0]!;
      const file = `${base}${audioFiles.length > 0 ? `-${audioFiles.length + 1}` : ""}.${EXTENSIONS[mime] ?? "bin"}`;
      writeFileSync(file, Buffer.from(block.data, "base64"));
      audioFiles.push(file);
    }
  }
  const textFile = `${base}.txt`;
  writeFileSync(textFile, [
    `Pedido: ${options.request.trim()}`, `Modelo: ${options.model}`, `Interação: ${interaction.id}`, `Situação: ${interaction.status}`,
    `Áudio enviado: ${seconds(audio.durationSec)}`, `Tempo de geração: ${seconds(elapsedMs / 1000)}`, "", ...texts, "",
  ].join("\n"));
  log(`Tempo de geração: ${seconds(elapsedMs / 1000)}.`);
  for (const file of audioFiles) log(`Áudio salvo em ${file}`);
  log(`Texto salvo em ${textFile}`);
  if (audioFiles.length === 0) log(`O Lyria respondeu sem áudio (situação: ${interaction.status}). Veja o motivo no arquivo de texto.`);
  return { audioFiles, textFile, elapsedMs };
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { "confirmo-custo": { type: "boolean" }, repetir: { type: "boolean" }, wav: { type: "boolean" }, modelo: { type: "string" }, ajuda: { type: "boolean" } },
  });
  const [file, ...words] = positionals;
  if (values.ajuda || !file) { console.log(USAGE); return values.ajuda ? 0 : 1; }
  loadEnv();
  const result = await finishWithLyria(
    {
      file: resolve(file), request: words.join(" "), confirmed: values["confirmo-custo"] ?? false, repeat: values.repetir ?? false,
      wavOutput: values.wav ?? false, model: values.modelo ?? (process.env.LYRIA_MODEL || "lyria-4"),
    },
    {
      log: console.log,
      createClient: async () => {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) throw new Error("falta GEMINI_API_KEY no arquivo .env da raiz do projeto. Nada foi enviado.");
        const { GoogleGenAI } = await import("@google/genai");
        return new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1beta" } });
      },
    },
  );
  return result && result.audioFiles.length > 0 ? 0 : 1;
}

if (isMain(import.meta.url)) await runCli(main);
