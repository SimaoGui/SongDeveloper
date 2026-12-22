/**
 * Monta os arquivos de apps/web/public/timbres a partir de uma cópia de gleitz/midi-js-soundfonts:
 *   git clone --filter=blob:none --no-checkout https://github.com/gleitz/midi-js-soundfonts
 *   npm run timbres -- caminho/da/copia
 * Precisa do ffmpeg. Só é usado para refazer os timbres; instalar e montar o app não passa por aqui.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findOnset, writePack, type Channels, type Pack } from "@songdev/web/pack";
import { centsOff, findLoop, loudness } from "./measure.ts";
import { fileOf, SOURCES, STEP, type Source } from "./sources.ts";

const RATE = 48_000;
const LOUDNESS = 0.1;
const OUT = fileURLToPath(new URL("../../../apps/web/public/timbres/", import.meta.url));

function decode(path: string): Channels {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", String(RATE), "-"], { maxBuffer: 1 << 26 });
  const samples = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const [left, right] = [0, 1].map((c) => Float32Array.from({ length: samples.length / 2 }, (_, i) => samples[i * 2 + c]!)) as [Channels[0], Channels[0]];
  return left.every((x, i) => Math.abs(x - right[i]!) < 1e-4) ? [left] : [left, right];
}

const round = (x: number, digits: number) => Number(x.toFixed(digits));

function build(clone: string, { file, from, to, held = false }: Source): { pack: Pack; report: string } {
  const midis = Array.from({ length: Math.floor((to - from) / STEP) + 1 }, (_, i) => from + i * STEP);
  execFileSync("git", ["-C", clone, "checkout", "-q", "HEAD", "--", ...midis.map((midi) => fileOf(file, midi))], { stdio: "inherit" });
  const likeness: number[] = [];
  const notes = midis.flatMap((midi) => {
    const path = join(clone, fileOf(file, midi));
    const whole = decode(path);
    const { start } = findOnset(whole, RATE);
    const channels = whole.map((x) => x.slice(start));
    const loud = loudness(channels, RATE);
    // Algumas notas da coleção vieram mudas; a vizinha cobre o lugar delas.
    if (loud < 1e-3) { console.warn(`  ${file}: nota ${midi} muda, deixada de fora`); return []; }
    const loop = findLoop(channels, RATE);
    if (loop) likeness.push(loop.likeness);
    return [{
      midi, cents: round(centsOff(channels, RATE, midi, Math.round(RATE * 0.05)), 1), gain: round(LOUDNESS / loud, 3),
      loop: loop?.loop ? [round(loop.loop[0], 5), round(loop.loop[1], 5)] as const : null, slope: round(loop?.slope ?? 0, 3),
      audio: new Uint8Array(readFileSync(path)),
    }];
  });
  const cents = notes.map((n) => Math.abs(n.cents)), gains = notes.map((n) => 20 * Math.log10(n.gain));
  return {
    pack: { source: `FluidR3_GM/${file}`, held, notes },
    report: `${notes.length} notas, ${likeness.length} com repetição (semelhança mínima ${Math.min(...likeness, 1).toFixed(2)}), desvio máximo ${Math.max(...cents)} cents, ganho de ${Math.min(...gains).toFixed(0)} a ${Math.max(...gains).toFixed(0)} dB`,
  };
}

const [clone, only] = process.argv.slice(2);
if (!clone) throw new Error("Diga onde está a cópia: npm run timbres -- caminho/da/copia [timbre]");
mkdirSync(OUT, { recursive: true });
let total = 0;
for (const [id, source] of Object.entries(SOURCES)) {
  if (only && id !== only) continue;
  const { pack, report } = build(resolve(clone), source);
  const file = writePack(pack);
  writeFileSync(join(OUT, `${id}.bin`), file);
  total += file.length;
  console.log(`${id}: ${(file.length / 1024).toFixed(0)} KB, ${report}`);
}
console.log(`total: ${(total / 1024 / 1024).toFixed(1)} MB`);
