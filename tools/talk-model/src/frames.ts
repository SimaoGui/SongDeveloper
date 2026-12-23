/**
 * Mede a altura de cada gravação de treino com o mesmo ouvido do app.
 * Uso: npx tsx tools/talk-model/src/frames.ts <pasta> <saida.json> [parte] [de quantas]
 * A pasta tem `fala/*.wav` e `canto/*.wav`, em PCM de 16 bits. As partes deixam rodar em vários processos.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeWav, Ear } from "@songdev/listen";
import { rnnoiseFromDisk } from "../../../packages/listen/test/rnnoise.ts";

const [folder, output, part = "0", parts = "1"] = process.argv.slice(2);
if (!folder || !output) throw new Error("Uso: npx tsx tools/talk-model/src/frames.ts <pasta> <saida.json> [parte] [de quantas]");
const rnnoise = await rnnoiseFromDisk();
const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
const clips = ["fala", "canto"].flatMap((kind) => readdirSync(join(folder, kind)).filter((file) => file.endsWith(".wav")).sort().map((file) => ({ kind, file })));
const measured = clips.filter((_, i) => i % Number(parts) === Number(part)).map(({ kind, file }) => {
  const { samples, sampleRate } = decodeWav(readFileSync(join(folder, kind, file)));
  const { frames, notes } = new Ear(sampleRate, rnnoise).finish(samples);
  return { kind, file, hz: frames.map((f) => round(f.hz ?? 0, 2)), rms: frames.map((f) => round(f.rms, 5)), notes: notes.map((n) => [round(n.startSec, 3), round(n.durationSec, 3)]) };
});
writeFileSync(output, JSON.stringify(measured));
console.log(`${measured.length} gravações em ${output}`);
