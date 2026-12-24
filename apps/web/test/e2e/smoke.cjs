/**
 * Passa pela tela inteira em um navegador de verdade, com a versão de produção e uma API de mentira.
 * Uso, na raiz do projeto: node apps/web/test/e2e/smoke.cjs [estudio|barra|secoes|timbres|abrir|canto|ruido|falar|voltas|correcao|gravacoes]
 * Precisa do Playwright instalado, com o Chromium.
 */
const { spawn } = require("node:child_process");
const { mkdtempSync, readFileSync, rmSync, statSync } = require("node:fs");
const { isDeepStrictEqual } = require("node:util");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { chromium } = require("playwright");

const root = resolve(__dirname, "../..");
const API_PORT = Number(process.env.SMOKE_API_PORT || 8791);
const WEB_PORT = Number(process.env.SMOKE_WEB_PORT || 5191);
const URL = `http://127.0.0.1:${WEB_PORT}/`;

/** O erro do servidor que o próprio teste pede. */
const EXPECTED = /status of 502/;

let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "ok   " : "FALHA"} ${name}${detail === "" ? "" : ` (${detail})`}`);
}

/** Troca o microfone por um cantor sintético e deixa medir o som que sai. Roda na página, antes do app. */
function fakeStudio() {
  const connect = AudioNode.prototype.connect;
  const Real = window.AudioContext;
  window.AudioContext = class extends Real {
    constructor(options) {
      super(options);
      window.studio = this;
      this.mouth = this.createGain();
      this.meter = this.createAnalyser();
      this.meter.fftSize = 32768;
    }
  };
  AudioNode.prototype.connect = function (to, ...rest) {
    if (window.studio && to === window.studio.destination) connect.call(this, window.studio.meter);
    return connect.call(this, to, ...rest);
  };
  navigator.mediaDevices.getUserMedia = async () => {
    const mic = window.studio.createMediaStreamDestination();
    connect.call(window.studio.mouth, mic);
    return mic.stream;
  };
  window.sing = (hz, delay, seconds) => {
    const at = window.studio.currentTime + delay;
    const gain = window.studio.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.25, at + 0.015);
    gain.gain.setValueAtTime(0.25, at + seconds * 0.85);
    gain.gain.linearRampToValueAtTime(0, at + seconds * 0.95);
    connect.call(gain, window.studio.mouth);
    for (const [n, level] of [[1, 1], [2, 0.6], [3, 0.4], [4, 0.2]]) {
      const osc = window.studio.createOscillator();
      const harmonic = window.studio.createGain();
      harmonic.gain.value = level / 2;
      osc.frequency.value = hz * n;
      connect.call(osc, harmonic);
      connect.call(harmonic, gain);
      osc.start(at);
      osc.stop(at + seconds);
    }
  };
  /** Fala de mentira: sílabas curtas em que a altura nunca para. Os números vêm de uma lista fixa, para sair sempre igual. */
  window.speak = (delay, seconds) => {
    let seed = 7;
    const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const start = window.studio.currentTime + delay;
    for (let t = 0; t < seconds;) {
      const words = 4 + Math.floor(next() * 5);
      for (let k = 0; k < words && t < seconds; k++) {
        const length = 0.08 + next() * 0.09, at = start + t, gain = window.studio.createGain();
        const hz = (offset) => 125 * 2 ** ((5 * (1 - k / words) + offset) / 12);
        const [from, to] = [hz(next() * 7 - 4), hz(next() * 7 - 4)];
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(0.12 + next() * 0.12, at + 0.02);
        gain.gain.linearRampToValueAtTime(0, at + length);
        connect.call(gain, window.studio.mouth);
        for (const [n, level] of [[1, 1], [2, 0.7], [3, 0.5], [4, 0.3]]) {
          const osc = window.studio.createOscillator(), harmonic = window.studio.createGain();
          harmonic.gain.value = level / 2;
          osc.frequency.setValueAtTime(from * n, at);
          osc.frequency.linearRampToValueAtTime(to * n, at + length);
          connect.call(osc, harmonic);
          connect.call(harmonic, gain);
          osc.start(at);
          osc.stop(at + length);
        }
        t += length + (next() < 0.5 ? 0.05 : 0.01);
      }
      t += 0.12 + next() * 0.12;
    }
  };
  /** Ventilador ligado: ruído com mais força no grave, até chamar a função devolvida. */
  window.fan = (level) => {
    const { sampleRate } = window.studio;
    const buffer = new AudioBuffer({ length: sampleRate * 3, sampleRate, numberOfChannels: 1 });
    const wave = buffer.getChannelData(0);
    for (let i = 0, low = 0; i < wave.length; i++) { low = 0.98 * low + 0.02 * (Math.random() * 2 - 1); wave[i] = low * 9 * level + (Math.random() * 2 - 1) * 0.2 * level; }
    const source = window.studio.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    connect.call(source, window.studio.mouth);
    source.start();
    window.fanOff = () => source.stop();
  };
  window.loudness = () => {
    const wave = new Float32Array(32768);
    window.studio.meter.getFloatTimeDomainData(wave);
    return 20 * Math.log10(Math.sqrt(wave.reduce((sum, v) => sum + v * v, 0) / wave.length) + 1e-9);
  };
}

const getSong = async (page) => (await page.request.get(`${URL}api/song`)).json();

/** Toca em Cantar e espera a contagem acabar. */
async function startSinging(page) {
  await page.locator("#cantar").click();
  await page.waitForSelector(".vivo");
}

/** Canta três notas a partir do tempo 1. */
async function singThree(page) {
  await startSinging(page);
  await page.evaluate(() => { [220, 261.63, 329.63].forEach((hz, i) => window.sing(hz, 0.2 + i * 0.6, 0.55)); });
}

async function studioTest(page) {
  await page.goto(URL);
  await page.waitForSelector(".comeco");
  check("abre no estado vazio", (await page.locator(".comeco button").allTextContents()).map((text) => text.startsWith("“")).join() === "true,true,true,false");

  for (const [i, text] of ["Monta uma bateria", "Cria um baixo", "Quero um teclado base"].entries()) {
    await page.fill("#pedido", text);
    await page.keyboard.press("Enter");
    await page.waitForFunction((n) => document.querySelectorAll(".faixa").length === n, i + 1);
  }
  check("pedido digitado durante outro vai logo depois", true);
  await page.waitForTimeout(1500);
  const loud = await page.evaluate(() => window.loudness());
  check("três partes tocando", loud > -35 && loud < -6, `${loud.toFixed(1)} dB`);

  for (const button of await page.locator('[aria-label^="Silenciar"]').all()) await button.click();
  await page.waitForTimeout(3500);
  const quiet = await page.evaluate(() => window.loudness());
  check("mudo silencia", quiet < -70, `${quiet.toFixed(1)} dB`);

  await page.getByRole("button", { name: "Desfazer" }).click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label^="Silenciar"][aria-pressed="true"]').length === 2);
  check("desfazer volta um passo", true);

  await page.locator(".topo .campo input").fill("");
  await page.keyboard.press("Tab");
  await page.waitForTimeout(300);
  const { song } = await getSong(page);
  check("BPM vazio mantém o andamento", song.bpm === 110 && (await page.locator(".topo .campo input").inputValue()) === "110", `${song.bpm}`);

  await page.locator(".faixa").nth(1).locator(".nota").first().click();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  const before = song.parts[1].notes[0].pitch;
  // As setas esperam a pessoa parar, e vão em um comando só.
  await page.waitForResponse((r) => r.url().endsWith("/api/command"));
  const after = (await getSong(page)).song.parts[1].notes[0].pitch;
  check("as setas corrigem uma nota da faixa", before === "A1" && after === "B1", `${before} para ${after}`);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  check("cabe em 390 px", width === 390, `${width} px`);
  await page.setViewportSize({ width: 1280, height: 800 });
}

async function playheadTest(page) {
  await page.request.post(`${URL}api/_teste`, { data: { reset: true } });
  const notes = [0, 4, 8, 12].map((startBeat, i) => ({ pitch: ["A3", "C4", "E4", "G4"][i], startBeat, beats: 4, velocity: 0.8 }));
  await page.request.post(`${URL}api/command`, { data: { tool: "add_part", args: { name: "cordas", instrument: "strings", events_from: "written", notes } } });
  await page.reload();
  await page.waitForSelector(".faixa");
  const ruler = await page.locator(".compassos").boundingBox(), lane = await page.locator(".faixa .grade").boundingBox();
  const x = (beat) => ruler.x + (beat / 16) * ruler.width, onLane = lane.y + lane.height - 6;
  const beat = () => page.evaluate(() => Number(document.querySelector(".app").style.getPropertyValue("--agora")) * 16);
  const near = (value, wanted, slack = 0.05) => Math.abs(value - wanted) <= slack;
  const drag = async (from, to, y) => { await page.mouse.move(x(from), y); await page.mouse.down(); await page.mouse.move(x((from + to) / 2), y, { steps: 4 }); await page.mouse.move(x(to), y, { steps: 4 }); };

  await drag(0, 9.5, onLane);
  await page.waitForTimeout(60);
  check("a barra acompanha o mouse, pega no meio da faixa", near(await beat(), 9.5), `${await beat()}`);
  await page.mouse.up();
  await page.waitForTimeout(60);
  check("e fica onde soltou, sem começar a tocar", near(await beat(), 9.5) && await page.getByRole("button", { name: "Tocar", exact: true }).isVisible(), `${await beat()}`);
  await page.getByRole("button", { name: "Tocar", exact: true }).click();
  await page.waitForTimeout(700);
  const playing = await beat(), loud = await page.evaluate(() => window.loudness());
  check("o Tocar começa dali", playing > 9.5 && playing < 11.5, playing.toFixed(2));
  check("no meio de uma nota longa, o resto dela soa", loud > -45, `${loud.toFixed(1)} dB`);

  await page.mouse.click(x(2), ruler.y + 14);
  await page.waitForTimeout(500);
  const jumped = await beat();
  check("tocando, clicar na régua leva a música para lá", jumped > 2 && jumped < 3.6, jumped.toFixed(2));
  await page.getByRole("button", { name: "Pausar", exact: true }).click();

  const slider = page.getByRole("slider", { name: "De onde a música toca" });
  await slider.focus();
  await page.keyboard.press("Home");
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(60);
  check("as setas andam uma batida por vez", near(await beat(), 6) && (await slider.getAttribute("aria-valuetext")) === "compasso 2, tempo 3", `${await beat()}`);

  await drag(6, 12, onLane);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.waitForTimeout(60);
  check("Esc devolve a barra ao lugar", near(await beat(), 6), `${await beat()}`);

  const note = await page.locator(".faixa .nota").nth(1).boundingBox();
  await page.mouse.click(x(6), note.y + note.height / 2);
  check("a nota embaixo da barra ainda pode ser escolhida", (await page.locator('.faixa .nota[aria-pressed="true"]').count()) === 1);
  await drag(6, 3, note.y + note.height / 2);
  await page.mouse.up();
  await page.waitForTimeout(60);
  check("arrastar por cima dela não troca a escolha", near(await beat(), 3) && (await page.locator(".faixa .nota").nth(1).getAttribute("aria-pressed")) === "true", `${await beat()}`);
}

/** Uma música com introdução, verso e refrão: tocar, repetir, mudar e baixar. */
async function sectionsTest(page) {
  await page.request.post(`${URL}api/_teste`, { data: { reset: true } });
  const send = async (tool, args) => (await page.request.post(`${URL}api/command`, { data: { tool, args } })).json();
  const ask = async (text) => { await page.fill("#pedido", text); await page.keyboard.press("Enter"); };
  await send("set_song", { bpm: 200 });
  await page.request.post(`${URL}api/turn`, { data: { text: "teclado base", context: { playing: false, positionBeat: 0 } } });
  await page.request.post(`${URL}api/turn`, { data: { text: "bateria", context: { playing: false, positionBeat: 0 } } });
  await page.reload();
  await page.waitForSelector(".faixa");
  check("sem seções, a tela é a de um loop só", (await page.locator(".secoes").count()) === 0);
  await page.getByRole("button", { name: "Dividir em introdução, verso e refrão" }).click();
  await page.waitForSelector(".secao");
  const names = () => page.locator(".secao-nome").allInnerTexts();
  check("dividir cria a introdução, os versos, os refrões e o final", (await names()).join() === "Introdução,Verso,Refrão,Verso,Refrão,Final", (await names()).join());
  const lane = (name) => page.locator(".faixa", { hasText: name });
  check("quem não toca na introdução aparece apagado", (await lane("Bateria").getAttribute("data-muda")) === "sim" && (await lane("Bateria").innerText()).includes("Não toca aqui") && (await lane("Teclado").getAttribute("data-muda")) === null);

  await ask("Coloca um coral angelical só no refrão");
  await page.waitForFunction(() => document.querySelectorAll(".faixa").length === 3);
  const silentIn = async (part) => { const { song } = await getSong(page), { id } = song.parts.find((p) => p.name === part); return song.sections.filter((s) => s.silent.includes(id)).map((s) => s.id).join(); };
  check("um pedido põe a parte só no refrão", (await silentIn("coral")) === "introducao,verso,verso-2,final", await silentIn("coral"));
  await page.waitForFunction(() => document.querySelectorAll(".secao")[2].dataset.aqui === "sim");
  await page.getByRole("button", { name: "Pausar", exact: true }).waitFor();
  check("e a música começa por ele, para dar para ouvir", true);
  await page.getByRole("button", { name: "Pausar", exact: true }).click();

  const place = () => page.evaluate(() => {
    const style = document.querySelector(".app").style, blocks = [...document.querySelectorAll(".secao")];
    return { block: blocks.findIndex((b) => b.dataset.aqui), beat: Number(style.getPropertyValue("--agora")) * 16, within: Number(style.getPropertyValue("--na-secao")) };
  });
  const block = (i) => page.locator(".secao").nth(i);
  const box = await block(2).boundingBox();
  await block(0).click();
  await page.waitForTimeout(100);
  check("clicar em uma seção leva para ela, sem começar a tocar", (await place()).block === 0 && await page.getByRole("button", { name: "Tocar", exact: true }).isVisible());
  await page.mouse.click(box.x + box.width * 0.75, box.y + 12);
  await page.waitForTimeout(100);
  const jumped = await place();
  check("clicar na segunda metade do refrão leva para a segunda volta dele", jumped.block === 2 && Math.abs(jumped.within - 0.5) < 0.01, JSON.stringify(jumped));
  check("e o coral acende", (await lane("Coral").getAttribute("data-muda")) === null);

  await page.getByRole("button", { name: "Repetir 1º Refrão" }).click();
  await page.getByRole("button", { name: "Tocar", exact: true }).click();
  // Uma volta dura 4,8 s: a partir da segunda, o refrão recomeça.
  await page.waitForTimeout(5600);
  const looped = await place(), loud = await page.evaluate(() => window.loudness());
  check("repetindo, o fim do refrão volta ao começo dele", looped.block === 2 && looped.within < 0.3, JSON.stringify(looped));
  check("com som", loud > -40, `${loud.toFixed(1)} dB`);
  const ruler = await page.locator(".compassos").boundingBox();
  await block(2).click({ position: { x: box.width * 0.75, y: 12 } });
  await page.mouse.click(ruler.x + ruler.width * 0.85, ruler.y + 14);
  await page.getByRole("button", { name: "Repetir 1º Refrão" }).click();
  await page.waitForTimeout(1600);
  const after = await place();
  check("sem repetir, depois do refrão vem o verso", after.block === 3 && after.within < 0.2, JSON.stringify(after));
  await ask("Repete o refrão");
  await page.waitForFunction(() => document.querySelectorAll(".secao")[2].dataset.aqui === "sim");
  check("pedir para repetir o refrão leva para ele", await page.getByRole("button", { name: "Repetir 1º Refrão" }).getAttribute("aria-pressed") === "true");

  // Cantado durante a repetição, o canto entra só ali.
  await page.getByRole("button", { name: "Pausar", exact: true }).click();
  await singThree(page);
  await page.waitForTimeout(2300);
  await page.getByRole("button", { name: /^Pronto/ }).click();
  await page.waitForSelector(".conferir .bloco");
  await page.getByRole("button", { name: /^Colocar como/ }).click();
  await page.waitForFunction(() => document.querySelectorAll(".faixa").length === 4);
  const sung = (await getSong(page)).song.parts.at(-1).name;
  check("com o refrão se repetindo, o canto entra só nele", (await silentIn(sung)) === "introducao,verso,verso-2,refrao-2,final", await silentIn(sung));
  await page.getByRole("button", { name: "Pausar", exact: true }).click();
  await page.getByRole("button", { name: "Repetir 1º Refrão" }).click();

  // O painel de uma seção.
  await page.getByRole("button", { name: /^Introdução, 4 compassos/ }).click();
  await page.locator(".secoes .faixa-nome").click();
  const panel = page.locator(".painel");
  await panel.getByRole("switch", { name: "Bateria" }).click();
  await page.waitForFunction(() => !document.querySelectorAll(".faixa")[1].dataset.muda);
  check("ligar a bateria na introdução faz ela tocar ali", (await silentIn("bateria de disco")) === "final", await silentIn("bateria de disco"));
  await panel.getByRole("button", { name: "Alongar" }).click();
  await page.waitForSelector('.secao[aria-label^="Introdução, 8 compassos"]');
  await panel.getByRole("button", { name: "Encurtar" }).click();
  await page.waitForSelector('.secao[aria-label^="Introdução, 4 compassos"]');
  await panel.getByLabel("Compassos da seção").fill("2");
  await page.keyboard.press("Enter");
  await page.waitForSelector('.secao[aria-label^="Introdução, 2 compassos"]');
  await page.waitForTimeout(100);
  check("uma seção mais curta que o loop apaga o que não toca", (await page.locator(".app").evaluate((e) => e.style.getPropertyValue("--fim"))) === "0.5000");
  await panel.getByLabel("Nome").fill("Abertura");
  await page.keyboard.press("Enter");
  await page.waitForSelector('.painel[aria-label="Abertura"]');
  await panel.getByRole("button", { name: "Ponte", exact: true }).click();
  await page.waitForSelector('.painel[aria-label="Ponte"]');
  await panel.getByRole("button", { name: "Mover para depois" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".secao-nome")[2].textContent === "Ponte");
  check("dá para mudar o nome, acrescentar e mover", (await names()).join() === "Abertura,Verso,Ponte,Refrão,Verso,Refrão,Final", (await names()).join());
  check("a barra acompanha a seção que mudou de lugar", (await place()).block === 2);
  await panel.getByRole("button", { name: "Tirar", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll(".secao").length === 6);
  check("tirar a seção fecha o painel dela", (await panel.count()) === 0);

  // O WAV tem a música inteira. Baixado e aberto de novo, traz as seções.
  const saved = (await getSong(page)).song, bars = saved.sections.reduce((sum, s) => sum + s.bars, 0), seconds = (bars * 4 * 60) / saved.bpm;
  await page.getByRole("button", { name: "Baixar", exact: true }).click();
  check("o menu diz que é a música inteira", (await page.locator("#baixar").innerText()).includes(`A música inteira, com 0:${Math.round(seconds)}`), `${seconds} s`);
  const [file] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), page.locator("#baixar").getByRole("button", { name: "WAV" }).click()]);
  const wav = readFileSync(await file.path()), rate = wav.readUInt32LE(24), at = wav.indexOf("data"), length = wav.readUInt32LE(at + 4) / 4;
  check("o WAV vai do começo ao fim, com a última nota sumindo", length / rate >= seconds && length / rate < seconds + 6.5 && file.suggestedFilename().startsWith("musica 200 bpm"), `${(length / rate).toFixed(2)} s, ${file.suggestedFilename()}`);
  const level = (from, to) => { let sum = 0, n = 0; for (let i = Math.round(from * rate); i < to * rate; i++, n++) sum += (wav.readInt16LE(at + 8 + i * 4) / 32768) ** 2; return 10 * Math.log10(sum / n + 1e-9); };
  const starts = saved.sections.map((_, i) => saved.sections.slice(0, i).reduce((sum, s) => sum + (s.bars * 240) / saved.bpm, 0));
  const verse = level(starts[1] + 2, starts[2]), chorus = level(starts[2] + 2, starts[3]), end = level(starts[5] + 2, starts[5] + 4.8);
  check("e o refrão soa mais cheio que o verso e que o final", chorus > verse + 0.2 && verse > end + 5, `verso ${verse.toFixed(1)}, refrão ${chorus.toFixed(1)}, final ${end.toFixed(1)} dB`);
  await page.request.post(`${URL}api/_teste`, { data: { reset: true } });
  await page.reload();
  await page.waitForSelector(".comeco");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Abrir um projeto salvo", exact: true }).click()]);
  await chooser.setFiles({ name: "musica.wav", mimeType: "audio/wav", buffer: wav });
  await page.waitForSelector(".secao");
  check("o WAV abre de volta com as seções", isDeepStrictEqual((await getSong(page)).song, saved));

  await page.setViewportSize({ width: 390, height: 844 });
  await block(5).click();
  await page.waitForTimeout(200);
  const last = await block(5).boundingBox(), width = await page.evaluate(() => document.documentElement.scrollWidth);
  check("no celular, a fila anda até a seção escolhida", width === 390 && last.x >= 0 && last.x + last.width <= 391 && (await place()).block === 5, `${width} px, ${last.x.toFixed(0)} a ${(last.x + last.width).toFixed(0)}`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator(".secoes .faixa-nome").click();
  await panel.getByRole("button", { name: "Voltar a um loop só" }).click();
  await page.waitForFunction(() => !document.querySelector(".secoes"));
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await page.waitForSelector(".secao");
  check("voltar a um loop só pode ser desfeito", (await names()).length === 6);
}

async function timbreTest(page) {
  await page.request.post(`${URL}api/_teste`, { data: { reset: true } });
  await page.reload();
  await page.waitForSelector(".comeco");
  await page.fill("#pedido", "Quero um teclado base");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Pausar" }).click();
  await page.waitForTimeout(3500);

  await page.getByRole("button", { name: /^Timbre de/ }).click();
  const [file] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/timbres/harpsichord.bin")),
    page.locator(".timbre", { hasText: "Cravo" }).click(),
  ]);
  check("o arquivo do timbre vem do próprio app", file.ok());
  let loud = -Infinity;
  for (let i = 0; i < 20 && loud < -45; i++) { await page.waitForTimeout(100); loud = await page.evaluate(() => window.loudness()); }
  const [keys] = (await getSong(page)).song.parts;
  check("escolher o timbre muda a parte", keys.timbre === "harpsichord" && keys.instrument === "electric_piano", `${keys.timbre}`);
  check("e deixa ouvir, com a música parada", loud > -45, `${loud.toFixed(1)} dB`);

}

/** O que o app baixa volta para ele com as partes editáveis. */
async function openTest(page) {
  await page.request.post(`${URL}api/_teste`, { data: { reset: true } });
  await page.request.post(`${URL}api/turn`, { data: { text: "teclado base", context: { playing: false, positionBeat: 0 } } });
  await page.request.post(`${URL}api/turn`, { data: { text: "bateria", context: { playing: false, positionBeat: 0 } } });
  await page.reload();
  await page.waitForSelector(".faixa");
  const saved = (await getSong(page)).song;
  const get = async (choice) => {
    await page.getByRole("button", { name: "Baixar", exact: true }).click();
    const [file] = await Promise.all([page.waitForEvent("download"), page.locator("#baixar").getByRole("button", { name: choice }).click()]);
    return file;
  };
  const project = await get("Projeto"), wav = await get("WAV");
  const name = /^loop 110 bpm (La menor )?\d\d-\d\d \d\dh\d\dm\d\d\.(songdev|wav)$/;
  check("os nomes trazem dia e hora", name.test(project.suggestedFilename()) && name.test(wav.suggestedFilename()), `${project.suggestedFilename()} | ${wav.suggestedFilename()}`);
  const { size } = statSync(await wav.path());
  check("o WAV sai com uma volta inteira", size > 1_000_000, `${size} bytes`);
  const files = { projeto: { name: "loop.songdev", mimeType: "", buffer: readFileSync(await project.path()) }, wav: { name: "loop.wav", mimeType: "audio/wav", buffer: readFileSync(await wav.path()) } };
  const pick = async (button, file) => { const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: button, exact: true }).click()]); await chooser.setFiles(file); };

  for (const [kind, file] of Object.entries(files)) {
    await page.request.post(`${URL}api/_teste`, { data: { reset: true } });
    await page.reload();
    await page.waitForSelector(".comeco");
    await pick("Abrir um projeto salvo", file);
    await page.waitForSelector(".faixa");
    check(`com a tela vazia, o ${kind} abre direto e igual`, isDeepStrictEqual((await getSong(page)).song, saved));
  }

  await page.request.post(`${URL}api/command`, { data: { tool: "set_song", args: { bpm: 87 } } });
  await page.reload();
  await page.waitForSelector(".faixa");
  await pick("Abrir", files.projeto);
  await page.getByRole("alertdialog").getByRole("button", { name: "Voltar" }).click();
  check("com música na tela, pergunta antes", (await getSong(page)).song.bpm === 87);
  await pick("Abrir", files.projeto);
  await page.getByRole("alertdialog").getByRole("button", { name: "Abrir" }).click();
  await page.waitForSelector(".ultima:has-text('Abri a música, com 2 partes')");
  check("e troca", (await getSong(page)).song.bpm === saved.bpm);
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await page.waitForFunction(() => document.querySelector(".transporte input").value === "87");
  check("Desfazer traz a música anterior", (await getSong(page)).song.bpm === 87);

  const plain = Buffer.from(files.wav.buffer.subarray(0, 44 + 48_000));
  plain.writeUInt32LE(plain.length - 8, 4); plain.writeUInt32LE(48_000, 40);
  await pick("Abrir", { name: "antigo.wav", mimeType: "audio/wav", buffer: plain });
  await page.waitForSelector(".aviso:has-text('“antigo.wav”, gravado em ')");
  await pick("Abrir", { name: "nota.wav", mimeType: "audio/wav", buffer: Buffer.from("isto não é um som") });
  await page.waitForSelector(".aviso:has-text('não é um projeto nem um WAV daqui')");
  check("WAV sem a música e arquivo trocado são explicados", (await getSong(page)).song.bpm === 87);

  const drop = (type) => page.evaluate(([type, text]) => {
    const data = new DataTransfer();
    data.items.add(new File([text], "loop.songdev"));
    document.querySelector(".mesa").dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
  }, [type, files.projeto.buffer.toString()]);
  await drop("dragover");
  await page.waitForSelector('.app[data-soltar="sim"]');
  await drop("drop");
  await page.getByRole("alertdialog").getByRole("button", { name: "Abrir" }).click();
  await page.waitForFunction((bpm) => document.querySelector(".transporte input").value === String(bpm), saved.bpm);
  check("soltar o arquivo na tela também abre", (await page.locator('.app[data-soltar="sim"]').count()) === 0);
}

/** Com um pedido à espera, a conferência fica na tela, com tudo liberado, até a pessoa escolher. */
async function reviewWaits(page, name) {
  await page.waitForSelector(".conferir .bloco");
  await page.waitForTimeout(1500);
  const free = async (button) => page.getByRole("button", { name: button, exact: true }).isEnabled({ timeout: 500 }).catch(() => false);
  check(name, (await free("Como cantei")) && (await free("Usar neste pedido")) && (await getSong(page)).song.parts.length === 0);
}

async function singingTest(page) {
  await page.request.post(`${URL}api/_teste`, { data: { reset: true } });
  await page.reload();
  await page.waitForSelector(".comeco");
  await page.fill("#pedido", "Quero um teclado base tocando assim");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ultima:has-text('Agora cante')");
  await singThree(page);
  await page.waitForTimeout(1050);
  const reading = await page.locator(".leitura").innerText();
  check("nota e Hz ao vivo", /Dó/.test(reading) && /26[12],\d Hz/.test(reading), reading.replace(/\s+/g, " "));
  check("a tela inteira fica laranja enquanto canta", (await page.locator(".app").evaluate((e) => getComputedStyle(e).backgroundColor)) === "rgb(255, 87, 34)");
  await page.waitForTimeout(1300);
  await page.getByRole("button", { name: /^Pronto/ }).click();
  await reviewWaits(page, "depois de cantar, as opções ficam na tela até a pessoa escolher");
  await page.getByRole("button", { name: "Como cantei" }).click();
  check("e dá para usá-las", (await page.getByRole("button", { name: "Como cantei" }).getAttribute("aria-pressed")) === "true");
  await page.getByRole("button", { name: "Inteligente" }).click();
  await page.request.post(`${URL}api/_teste`, { data: { failNext: true } });
  await page.getByRole("button", { name: "Usar neste pedido" }).click();
  await page.waitForSelector(".ultima:has-text('não respondeu')");
  check("com erro do servidor, o canto continua na tela com o aviso", await page.locator(".conferir").isVisible());
  await page.getByRole("button", { name: "Usar neste pedido" }).click();
  await page.waitForSelector(".faixa");
  const pitches = (await getSong(page)).song.parts[0].notes.map((n) => n.pitch).join(" ");
  check("o canto vira a parte pedida", pitches === "A3 C4 E4", pitches);
}

async function noiseTest(page) {
  await page.request.post(`${URL}api/_teste`, { data: { reset: true } });
  await page.reload();
  await page.waitForSelector(".comeco");
  // O som só existe depois do primeiro clique, e o ventilador já estava ligado antes do canto.
  await page.locator("#cantar").click();
  await page.evaluate(() => window.fan(0.12));
  await page.waitForSelector(".vivo");
  await page.waitForTimeout(1200);
  check("só com ruído, nenhuma nota aparece ao vivo", (await page.locator(".vivo .bloco").count()) === 0);
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: /^Pronto/ }).click();
  await page.waitForSelector(".nada");
  check("só com ruído, o app diz que não ouviu notas", true);

  await page.locator("#cantar").click();
  await page.waitForSelector(".vivo");
  await page.evaluate(() => { [220, 261.63, 329.63].forEach((hz, i) => window.sing(hz, 0.2 + i * 0.6, 0.55)); });
  await page.waitForTimeout(2300);
  await page.getByRole("button", { name: /^Pronto/ }).click();
  await page.waitForSelector(".conferir .bloco");
  // Com ruído o app pode marcar uma nota certa como dúvida, com "?".
  const names = (await page.locator(".conferir .bloco").allInnerTexts()).join(" ").replace(/\?/g, "").replace(/\s+/g, " ");
  check("com ruído no fundo, ficam só as três notas cantadas", names === "Lá Dó Mi", names);
  await page.evaluate(() => window.fanOff());
}

/** O pedido falado e o canto na mesma gravação: "quero uma guitarra assim: da da da". */
async function speakingTest(page) {
  const start = async (data = {}) => {
    await page.request.post(`${URL}api/_teste`, { data: { reset: true, ...data } });
    await page.reload();
    await page.waitForSelector(".comeco");
    await page.locator("#cantar").click();
    await page.waitForSelector(".contagem strong");
  };
  const heard = async () => (await (await page.request.post(`${URL}api/_teste`, { data: {} })).json()).heardSeconds;
  const done = () => page.getByRole("button", { name: /^Pronto/ }).click();
  const melody = (delay) => page.evaluate((delay) => { [220, 261.63, 329.63, 293.66, 220].forEach((hz, i) => window.sing(hz, delay + i * 0.6, 0.55)); }, delay);
  const names = async () => (await page.locator(".conferir .bloco").allInnerTexts()).join(" ").replace(/\?/g, "").replace(/\s+/g, " ");

  // A fala começa ainda na contagem.
  await start();
  await page.evaluate(() => window.speak(0.2, 3));
  await melody(3.8);
  await page.waitForTimeout(7000);
  await done();
  await reviewWaits(page, "falando e cantando, as opções também esperam a pessoa");
  check("e nada foi enviado ainda", (await heard()).length === 0);
  await page.getByRole("button", { name: "Usar neste pedido" }).click();
  await page.waitForSelector(".faixa");
  const { notes } = (await getSong(page)).song.parts[0], [seconds] = await heard();
  check("a fala vai como pedido, e só o canto vira a parte", notes.map((n) => n.pitch).join(" ") === "A3 C4 E4 D4 A3" && notes[0].startBeat === 0, notes.map((n) => `${n.pitch}@${n.startBeat}`).join(" "));
  check("o pedido leva só o trecho falado", seconds > 3 && seconds < 4, `${seconds?.toFixed(1)} s`);

  await start();
  await page.evaluate(() => window.speak(0.2, 3.5));
  await page.waitForTimeout(4200);
  await done();
  await page.waitForSelector(".ultima:has-text('Agora cante')");
  check("quem só fala no Cantar é ouvido como no Falar", (await heard()).length === 1);

  await start({ keyless: true });
  await page.evaluate(() => window.speak(0.2, 3));
  await melody(3.8);
  await page.waitForTimeout(7000);
  await done();
  await page.waitForSelector(".conferir .bloco");
  check("sem a chave, o canto fica na tela sem a fala, e o aviso explica", (await names()) === "Lá Dó Mi Ré Lá" && (await page.locator(".aviso").innerText()).includes("Separei a sua fala do canto") && (await heard()).length === 0, await names());
  await page.getByRole("button", { name: "Era tudo canto" }).click();
  await page.getByRole("button", { name: "Era tudo canto" }).waitFor({ state: "detached" });
  await page.waitForSelector(".conferir .bloco");
  check("“Era tudo canto” traz de volta o que tinha saído", (await page.locator(".conferir .bloco").count()) > 5, await names());
  await page.request.post(`${URL}api/_teste`, { data: { reset: true } });
}

/** A mesma frase em duas voltas do loop, cada uma com erros para um lado. */
async function repeatTest(page) {
  await page.request.post(`${URL}api/_teste`, { data: { reset: true } });
  await page.request.post(`${URL}api/command`, { data: { tool: "set_song", args: { loop_bars: 2 } } });
  await page.reload();
  await page.waitForSelector(".comeco");
  await startSinging(page);
  const lapSeconds = 8 * 60 / 110;
  await page.evaluate((lap) => {
    const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
    [[57.3, 60.2, 63.6, 62.3, 59.8], [56.8, 59.6, 64.3, 61.8, 60.3]].forEach((notes, k) => notes.forEach((midi, i) => window.sing(hz(midi), 0.2 + k * lap + i * 0.6, 0.55)));
  }, lapSeconds);
  await page.waitForTimeout((lapSeconds + 3.6) * 1000);
  const done = Date.now();
  await page.getByRole("button", { name: /^Pronto/ }).click();
  await page.waitForSelector(".conferir .bloco");
  const wait = Date.now() - done, names = async () => (await page.locator(".conferir .bloco").allInnerTexts()).join(" ").replace(/\?/g, "").replace(/\s+/g, " ");
  check("a frase cantada duas vezes vira uma só", (await page.locator(".conferir").innerText()).includes("Você cantou a frase 2 vezes. Juntei as duas") && (await names()) === "Lá Dó Mi Ré Dó", `${await names()}, ${wait} ms depois do Pronto`);
  await page.getByRole("button", { name: "Usar só a primeira" }).click();
  await page.getByRole("button", { name: "Juntar as duas" }).waitFor();
  check("sem juntar, dá para aumentar o loop", await page.getByRole("button", { name: "Aumentar o loop para 4 compassos" }).isVisible());
  await page.getByRole("button", { name: "Juntar as duas" }).click();
  await page.getByRole("button", { name: "Usar só a primeira" }).waitFor();
  await page.getByRole("button", { name: "Colocar como teclado" }).click();
  await page.waitForSelector(".faixa");
  const { notes } = (await getSong(page)).song.parts[0];
  const text = notes.map((n) => `${n.pitch} ${Math.round(12 * Math.log2(n.sungHz / 440) * 10 + 690) / 10}`).join(", ");
  check("a música recebe a média das voltas", notes.length === 5 && notes.every((n, i) => Math.abs(12 * Math.log2(n.sungHz / 440) + 69 - [57.05, 59.9, 63.95, 62.05, 60.05][i]) < 0.15), text);
}

async function correctingTest(page) {
  await page.request.post(`${URL}api/_teste`, { data: { reset: true } });
  await page.reload();
  await page.waitForSelector(".comeco");
  await startSinging(page);
  await page.getByRole("button", { name: "Cancelar" }).click();
  await page.waitForSelector(".comeco");
  check("cancelar não deixa nada para trás", (await page.locator(".conferir").count()) === 0);

  await singThree(page);
  await page.waitForTimeout(2300);
  await page.getByRole("button", { name: /^Pronto/ }).click();
  await page.locator(".conferir .bloco").nth(1).click();
  await page.getByRole("button", { name: "Subir meio tom" }).click();
  await page.locator(".conferir .bloco").nth(2).click();
  await page.keyboard.press("Delete");
  await page.getByRole("button", { name: "Cantar de novo" }).click();
  await page.waitForSelector(".vivo");
  await page.getByRole("button", { name: "Cancelar" }).click();
  await page.waitForSelector(".conferir");
  check("cancelar o canto novo traz de volta o anterior, já corrigido", (await page.locator(".conferir .bloco").count()) === 2);
  check("o foco vai para o botão principal", await page.evaluate(() => document.activeElement.hasAttribute("data-principal")));
  await page.getByRole("button", { name: "Colocar como teclado" }).click();
  await page.waitForSelector(".faixa");
  const { notes, repeatBars } = (await getSong(page)).song.parts[0];
  const text = notes.slice(0, 2).map((n) => `${n.pitch} ${Math.round(n.sungHz)}`).join(", ");
  check("a correção vai junto, com o Hz cantado", text === "A3 220, C#4 262", text);
  check("a frase de um compasso se repete no loop", repeatBars === 1 && notes.length === 8, `${notes.length} notas`);
}

async function recordOne(page) {
  await page.getByRole("button", { name: "Gravar", exact: true }).click();
  await page.waitForSelector('.gravar-atual[data-passo="recording"]');
  await page.evaluate(() => window.sing(150, 0.1, 0.4));
  await page.waitForTimeout(900);
  await page.getByRole("button", { name: "Pronto" }).click();
  await page.getByRole("button", { name: "Salvar e seguir" }).click();
}

async function recordingTest(page) {
  await page.goto(`${URL}#/gravacoes`);
  await page.waitForSelector('.gravar-atual[data-passo="ready"]');
  await recordOne(page);
  await page.waitForSelector(".gravar-grupo [data-pronta]");
  const { recorded } = await (await page.request.get(`${URL}api/samples`)).json();
  check("gravação de teste salva", recorded.length === 1, recorded.join());

  await page.locator(".gravar-grupo [data-pronta]").click();
  await recordOne(page);
  await page.waitForSelector(".pergunta[open]");
  check("trocar uma gravação pronta pede confirmação", true);
  await page.getByRole("button", { name: "Trocar pela nova" }).click();
  await page.waitForSelector('.gravar-atual[data-passo="ready"]');
}

async function main() {
  process.env.PORT = String(API_PORT);
  const { build, preview } = await import("vite");
  const outDir = mkdtempSync(join(tmpdir(), "songdev-smoke-"));
  const api = spawn(process.execPath, ["--import", "tsx", join(__dirname, "fake-api.ts"), String(API_PORT)], { cwd: root, stdio: ["ignore", "pipe", "inherit"] });
  let web, browser;
  try {
    await new Promise((ready, fail) => { api.stdout.once("data", ready); api.once("exit", () => fail(new Error(`A API de teste não subiu na porta ${API_PORT}.`))); });
    await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
    web = await preview({ root, build: { outDir }, preview: { port: WEB_PORT } });
    browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(10_000);
    const problems = [];
    page.on("console", (m) => { if ((m.type() === "error" || m.type() === "warning") && !EXPECTED.test(m.text())) problems.push(m.text()); });
    page.on("pageerror", (e) => problems.push(e.message));
    await page.addInitScript(fakeStudio);
    const tests = { estudio: studioTest, barra: playheadTest, secoes: sectionsTest, timbres: timbreTest, abrir: openTest, canto: singingTest, ruido: noiseTest, falar: speakingTest, voltas: repeatTest, correcao: correctingTest, gravacoes: recordingTest };
    const only = process.argv[2];
    if (only && !tests[only]) throw new Error(`Não conheço o teste ${only}. Use um destes: ${Object.keys(tests).join(", ")}.`);
    if (only) await page.goto(URL);
    for (const [name, test] of Object.entries(tests)) if (!only || name === only) await test(page);
    check("sem erros no console", problems.length === 0, problems.join(" | "));
  } finally {
    await browser?.close();
    await web?.close();
    api.kill();
    rmSync(outDir, { recursive: true, force: true });
  }
  console.log(failures === 0 ? "Tudo certo." : `${failures} falha(s).`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
