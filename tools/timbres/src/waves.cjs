/**
 * Desenha a onda de cada timbre, a partir do som que o app toca, em apps/web/src/audio/timbre-waves.ts.
 * Uso, na raiz do projeto: node tools/timbres/src/waves.cjs
 * Precisa do Playwright instalado, com o Chromium. Só é usado quando um timbre muda.
 */
const { writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { chromium } = require("playwright");

const web = resolve(__dirname, "../../../apps/web");
const PORT = 5193;

/** Roda na página, com os módulos do app. Devolve a altura de cada ponto, de -1 a 1. */
async function draw(points) {
  const { renderLoop } = await import("/src/audio/render.ts");
  const { TIMBRES } = await import("/@fs" + location.hash.slice(1));
  const RATE = 48_000, SECONDS = 1.6, CYCLES = 6, HARMONICS = 5;
  const base = { id: "a", name: "a", source: "escrita", volumeDb: 0, muted: false, solo: false, darkness: 0, reverb: 0, echo: 0 };
  const song = (part) => ({ schema: 1, bpm: 120, key: { tonic: "A", mode: "minor" }, loopBars: 2, parts: [{ ...base, notes: [], hits: [], ...part }] });
  const waves = {};
  for (const [timbre, { instrument }] of Object.entries(TIMBRES)) {
    if (instrument === "drum_kit") {
      const hits = ["kick", "hihat_closed", "snare", "hihat_open"].map((drum, i) => ({ drum, startBeat: i * 0.75, velocity: 0.9 }));
      const sound = (await renderLoop(song({ instrument, timbre, hits }), RATE)).getChannelData(0).subarray(0, RATE * SECONDS);
      const size = Math.floor(sound.length / points);
      // Batidas não têm altura: aqui vale o volume, para cima e para baixo.
      const peaks = Array.from({ length: points }, (_, i) => sound.subarray(i * size, (i + 1) * size).reduce((m, x) => Math.max(m, Math.abs(x)), 0));
      const loudest = Math.max(...peaks);
      waves[timbre] = peaks.map((p, i) => (i % 2 ? -1 : 1) * Math.sqrt(p / loudest));
      continue;
    }
    const low = instrument.startsWith("bass"), pitch = low ? "A1" : "A3", hz = low ? 55 : 220;
    const sound = (await renderLoop(song({ instrument, timbre, notes: [{ pitch, startBeat: 0, beats: 2.4, velocity: 0.85 }] }), RATE)).getChannelData(0);
    const period = RATE / hz, size = Math.round(period * (low ? 2 : 6));
    // Um ciclo do meio da nota, começando onde a onda sobe, dá a forma; o volume ao longo do tempo dá o contorno.
    let start = Math.round(RATE * 0.12);
    while (!(sound[start - 1] <= 0 && sound[start] > 0) && start < RATE * 0.2) start++;
    const whole = Array.from({ length: 64 }, (_, i) => sound[Math.round(start + (i / 64) * period)]);
    // Só os primeiros harmônicos: num desenho deste tamanho, os outros viram borrão.
    const harmonics = Array.from({ length: HARMONICS }, (_, k) => [Math.cos, Math.sin].map((f) => whole.reduce((sum, y, i) => sum + y * f((2 * Math.PI * (k + 1) * i) / 64), 0) / 32));
    const cycle = whole.map((_, i) => harmonics.reduce((sum, [a, b], k) => sum + a * Math.cos((2 * Math.PI * (k + 1) * i) / 64) + b * Math.sin((2 * Math.PI * (k + 1) * i) / 64), 0)), top = Math.max(...cycle.map(Math.abs)) || 1;
    const loud = Array.from({ length: points }, (_, i) => {
      const at = Math.round((i / points) * SECONDS * RATE);
      return Math.sqrt(sound.subarray(at, at + size).reduce((sum, x) => sum + x * x, 0) / size);
    });
    const loudest = Math.max(...loud);
    waves[timbre] = loud.map((l, i) => (l / loudest) ** 0.8 * (cycle[Math.floor(((i / points) * CYCLES * 64) % 64)] / top));
  }
  return waves;
}

const CODE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const POINTS = 97;

(async () => {
  const { createServer } = await import("vite");
  const server = await createServer({ root: web, logLevel: "warn", server: { port: PORT } });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (e) => { throw e; });
    await page.route("**/desenho", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>desenho</title>" }));
    await page.goto(`http://127.0.0.1:${PORT}/desenho#${resolve(web, "../../packages/core/src/timbres.ts")}`);
    const waves = await page.evaluate(draw, POINTS);
    const lines = Object.entries(waves).map(([id, wave]) => `  ${id}: "${wave.map((y) => CODE[Math.min(63, Math.max(0, Math.round(31.5 - y * 28)))]).join("")}",`);
    writeFileSync(join(web, "src/audio/timbre-waves.ts"), `import type { TimbreId } from "@songdev/core";

/** Feito por tools/timbres/src/waves.cjs a partir do som de cada timbre. Cada letra é a altura de um ponto, de 0 a 63. */
const WAVES: Record<TimbreId, string> = {
${lines.join("\n")}
};
const CODE = "${CODE}";

/** Linha para um desenho de 64 × 32. */
export const timbreWave = (id: TimbreId): string =>
  [...WAVES[id]].map((letter, i, all) => \`\${i ? "L" : "M"}\${((i / (all.length - 1)) * 64).toFixed(1)} \${CODE.indexOf(letter) / 2}\`).join("");
`);
    console.log(`${lines.length} desenhos.`);
  } finally { await browser.close(); await server.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
