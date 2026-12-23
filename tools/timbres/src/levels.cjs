/**
 * Confere, no som que o app toca, a afinação e o volume de cada timbre, nota a nota em toda a região dele.
 * Uso, na raiz do projeto: node tools/timbres/src/levels.cjs [timbre ...]
 * Precisa do Playwright instalado, com o Chromium. A última coluna diz por quanto multiplicar o `level` em voices.ts.
 */
const { resolve } = require("node:path");
const { chromium } = require("playwright");

const web = resolve(__dirname, "../../../apps/web");
const PORT = Number(process.env.PORT ?? 5194);
/** Volume percebido de uma nota sozinha com força 0,8, em LUFS. O que toca acordes inteiros fica um pouco abaixo; o baixo, acima. */
const TARGET = {
  piano: -17.5, electric_piano: -17.2, organ: -18.5, pluck: -17.5, strings: -20, voices: -20, flute: -19, saxophone: -19, brass: -19, woodwinds: -19,
  synth_lead: -19, synth_pad: -21, bass_synth: -15, bass_electric: -15,
};

/** Roda na página, com os módulos do app. */
async function measure([id, measures]) {
  const RATE = 48_000, HOLD = 0.9, STEP = 1.25;
  const { TIMBRES } = await import("/@fs" + measures.replace(/tools\/.*/, "packages/core/src/timbres.ts"));
  const { playNote, needOf } = await import("/src/audio/voices.ts");
  const { prepareSounds } = await import("/src/audio/prepare.ts");
  const { readPack } = await import("/src/audio/pack.ts");
  const { centsOff, loudness } = await import("/@fs" + measures);
  const { instrument } = TIMBRES[id];
  if (instrument === "drum_kit") return null;
  const pack = needOf(id, { midi: 60, drum: null }, RATE).recording?.timbre;
  const own = pack && readPack(await (await fetch(`/timbres/${pack}.bin`)).arrayBuffer()).notes.map((n) => n.midi);
  const [from, to] = own ? [own[0], own.at(-1)] : instrument.startsWith("bass") ? [28, 55] : [40, 88];
  const midis = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  await prepareSounds(midis.map((midi) => needOf(id, { midi, drum: null }, RATE)));
  const ctx = new OfflineAudioContext(2, Math.ceil((midis.length * STEP + 1) * RATE), RATE);
  midis.forEach((midi, i) => playNote(ctx, ctx.destination, id, { midi, velocity: 0.8, time: i * STEP, seconds: HOLD }));
  const sound = await ctx.startRendering();
  const notes = midis.map((midi, i) => {
    const at = Math.round(i * STEP * RATE), cut = [0, 1].map((c) => sound.getChannelData(c).slice(at, at + Math.round(HOLD * RATE)));
    const first = cut[0].findIndex((x) => Math.abs(x) > 0.02 * cut[0].reduce((m, v) => Math.max(m, Math.abs(v)), 0));
    return { midi, cents: centsOff(cut, RATE, midi, Math.round(0.08 * RATE)), db: 20 * Math.log10(loudness(cut, RATE)) - 0.7, late: first / RATE };
  });
  return { instrument, notes };
}

const spread = (values) => { const mean = values.reduce((a, b) => a + b, 0) / values.length; return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length); };
/** O meio da região é onde o instrumento mais toca. */
const usual = (notes) => { const third = Math.floor(notes.length / 4); return notes.slice(third, notes.length - third); };

(async () => {
  const { createServer } = await import("vite");
  const server = await createServer({ root: web, logLevel: "warn", server: { port: PORT }, cacheDir: `node_modules/.vite-levels-${PORT}` });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.on("console", (m) => { if (m.type() !== "debug") console.log("página:", m.text()); });
    await page.route("**/medida", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>medida</title>" }));
    await page.goto(`http://127.0.0.1:${PORT}/medida`);
    const measures = resolve(__dirname, "measure.ts");
    const ids = process.argv.length > 2 ? process.argv.slice(2) : await page.evaluate(async (path) => (await import(/* @vite-ignore */ path)).TIMBRE_IDS, `/@fs${resolve(web, "../../packages/core/src/timbres.ts")}`);
    console.log("timbre".padEnd(20), "região".padEnd(8), "afinação (pior, em cents)".padEnd(27), "volume".padEnd(8), "desvio".padEnd(8), "nota mais fraca e mais forte".padEnd(30), "ajuste");
    for (const id of ids) {
      const found = await page.evaluate(measure, [id, measures]);
      if (!found) continue;
      const { instrument, notes } = found;
      const worst = notes.reduce((a, b) => (Math.abs(b.cents) > Math.abs(a.cents) ? b : a));
      const middle = usual(notes).map((n) => n.db), mean = 10 * Math.log10(middle.reduce((a, db) => a + 10 ** (db / 10), 0) / middle.length);
      const low = notes.reduce((a, b) => (b.db < a.db ? b : a)), high = notes.reduce((a, b) => (b.db > a.db ? b : a));
      console.log(id.padEnd(20), `${notes[0].midi}-${notes.at(-1).midi}`.padEnd(8), `${worst.cents.toFixed(1)} na nota ${worst.midi}`.padEnd(27), mean.toFixed(1).padEnd(8), spread(notes.map((n) => n.db)).toFixed(1).padEnd(8),
        `${(low.db - mean).toFixed(1)} na ${low.midi}, +${(high.db - mean).toFixed(1)} na ${high.midi}`.padEnd(30), (10 ** ((TARGET[instrument] - mean) / 20)).toFixed(3));
    }
  } finally { await browser.close(); await server.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
