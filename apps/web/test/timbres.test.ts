import { DRUMS, emptySong, INSTRUMENTS, TIMBRE_IDS, TIMBRES, timbresOf } from "@songdev/core";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isKit, isRecordedKit, kitSlot, LAYERS, TAKES } from "../src/audio/kits.ts";
import { findOnset, LOOP_FADE, nearest, prepareRecording, rateFor, readPack, writePack, type Channels } from "../src/audio/pack.ts";
import { needOf, needsOf } from "../src/audio/voices.ts";
import { hit, note, part } from "./songs.ts";

const RATE = 48_000;
const wave = (seconds: number, f: (t: number) => number): Channels[0] => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => f(i / RATE));
const sine = (hz: number, t: number) => Math.sin(2 * Math.PI * hz * t);
const recording = { cents: 0, gain: 1, loop: null, slope: 0 };

describe("arquivo de timbre", () => {
  const audio = (...bytes: number[]) => Uint8Array.from(bytes);
  const pack = { source: "teste", held: true, notes: [
    { ...recording, midi: 60, cents: -3.5, loop: [0.7, 2.9] as const, slope: 1.2, audio: audio(1, 2, 3) },
    { ...recording, midi: 63, audio: audio(9) },
  ] };
  it("volta igual depois de gravado", () => { expect(readPack(writePack(pack).buffer)).toEqual(pack); });
  it("recusa outra coisa, como a página que um servidor devolve no lugar do arquivo", () => {
    expect(() => readPack(new TextEncoder().encode("<!doctype html><html></html>").buffer)).toThrow(/não é um arquivo de timbre/);
    expect(() => readPack(new ArrayBuffer(0))).toThrow(/não é um arquivo de timbre/);
  });
  it("acha a nota mais próxima e a velocidade que a afina", () => {
    expect(nearest(pack.notes, 40).midi).toBe(60);
    expect(nearest(pack.notes, 62).midi).toBe(63);
    expect(rateFor({ midi: 60, cents: 0 }, 72)).toBeCloseTo(2, 9);
    // Gravada 20 centésimos acima, toca um pouco mais devagar.
    expect(1200 * Math.log2(rateFor({ midi: 60, cents: 20 }, 60))).toBeCloseTo(-20, 6);
  });
});

describe("ataque da gravação", () => {
  it("tira o silêncio do MP3 e começa no ataque, sem estalo", () => {
    const { channels: [x] } = prepareRecording([wave(1, (t) => (t < 0.05 ? 0 : sine(200, t) * Math.exp(-(t - 0.05) * 3)))], RATE, recording);
    const heard = x!.findIndex((v) => Math.abs(v) > 0.25) / RATE;
    expect(heard).toBeLessThan(0.004);
    expect(Math.abs(x![0]!)).toBeLessThan(1e-6);
  });
  it("som que enche devagar não chega atrasado", () => {
    const slow = wave(1.5, (t) => sine(300, t) * Math.min(1, Math.max(0, t - 0.03) / 0.3) ** 2);
    const { start, fade } = findOnset([slow], RATE);
    expect((start + fade) / RATE).toBeGreaterThan(0.12);
    expect(fade / RATE).toBeLessThanOrEqual(0.025);
  });
  it("silêncio não quebra nada", () => {
    expect(findOnset([new Float32Array(RATE)], RATE)).toEqual({ start: 0, fade: 0 });
    expect(prepareRecording([new Float32Array(RATE)], RATE, recording).channels[0]).toHaveLength(0);
  });
  it("canais iguais viram um só, e diferentes ficam os dois", () => {
    const a = wave(0.5, (t) => sine(200, t)), b = wave(0.5, (t) => -sine(200, t));
    expect(prepareRecording([a, a.slice()], RATE, recording).channels).toHaveLength(1);
    expect(prepareRecording([a, b], RATE, recording).channels).toHaveLength(2);
  });
});

describe("repetição das notas longas", () => {
  const levels = (x: Float32Array, from: number, to: number) => {
    const out: number[] = [];
    for (let at = Math.round(from * RATE); at + 960 <= to * RATE; at += 960) { let sum = 0; for (let i = at; i < at + 960; i++) sum += x[i]! ** 2; out.push(10 * Math.log10(sum / 960)); }
    return out;
  };
  /** O que se ouve quando o trecho dá várias voltas. */
  const looped = ({ channels: [x], loop }: ReturnType<typeof prepareRecording>, seconds: number) =>
    Float32Array.from({ length: seconds * RATE }, (_, i) => x![i < loop!.end ? i : loop!.start + ((i - loop!.start) % (loop!.end - loop!.start))]!);
  const step = (x: Float32Array) => x.reduce((max, v, i) => Math.max(max, i > RATE * 0.1 ? Math.abs(v - x[i - 1]!) : 0), 0);

  it("a emenda não estala nem afunda, mesmo com a onda um quarto de volta adiantada", () => {
    // São 321 voltas e um quarto: pior que qualquer repetição que o construtor aceita.
    const out = looped(prepareRecording([wave(3, (t) => 0.5 * sine(220, t))], RATE, { loop: [0.7, 0.7 + 321.25 / 220], slope: 0 }), 8);
    expect(step(out)).toBeLessThan(0.5 * 2 * Math.PI * 220 / RATE * 1.5);
    const heard = levels(out, 0.2, 8);
    expect(Math.max(...heard) - Math.min(...heard)).toBeLessThan(2);
  });
  it("som que decai fica plano no trecho, porque a queda é feita ao tocar", () => {
    const heard = levels(looped(prepareRecording([wave(3, (t) => 0.8 * sine(220, t) * Math.exp(-1.5 * t))], RATE, { loop: [0.8, 2.8], slope: 1.5 }), 8), 0.9, 8);
    expect(Math.max(...heard) - Math.min(...heard)).toBeLessThan(1.5);
  });
  it("sem repetição, o fim mudo é cortado e termina em zero", () => {
    const { channels: [x], loop } = prepareRecording([wave(3, (t) => (t < 1 ? sine(220, t) * 0.5 : 0))], RATE, recording);
    expect(loop).toBeNull();
    expect(x!.length / RATE).toBeLessThan(1.001);
    expect(Math.abs(x!.at(-1)!)).toBe(0);
  });
});

const DIR = fileURLToPath(new URL("../public/timbres/", import.meta.url));
describe("timbres do app", () => {
  const packs = new Set(TIMBRE_IDS.flatMap((id) => needOf(id, isKit(id) ? { midi: null, drum: "kick" } : { midi: 60, drum: null }, RATE).recording?.timbre ?? []));
  const melodic = [...packs].filter((id) => !isRecordedKit(id)), kits = [...packs].filter(isRecordedKit);
  it("todo instrumento tem pelo menos cinco timbres, menos o baixo sintetizado, com quatro", () => {
    for (const instrument of INSTRUMENTS) expect(timbresOf(instrument).length, instrument).toBeGreaterThanOrEqual(instrument === "bass_synth" ? 4 : 5);
  });
  it("cada gravação usada tem o seu arquivo, e nenhum sobra", () => {
    expect(readdirSync(DIR).filter((file) => file.endsWith(".bin")).sort()).toEqual([...packs].map((id) => `${id}.bin`).sort());
  });
  it("toda coleção usada está nos créditos", () => {
    const credits = readFileSync(`${DIR}CREDITOS.txt`, "utf8");
    // Pasta da coleção, que abre o campo "source" do arquivo, e o que a licença dela manda escrever.
    const wanted: Record<string, RegExp> = {
      "midi-js-soundfonts": /Frank Wen[\s\S]*CC BY 3\.0/, "MTG.SoloSax": /Music Technology Group[\s\S]*CC BY 4\.0/, coral: /VocalSet[\s\S]*Wilkins[\s\S]*CC BY 4\.0/,
      "jlearman.jRhodes3c": /Jeff Learman[\s\S]*jlearman\.jRhodes3d[\s\S]*CC BY 4\.0/, "GregSullivan.E-Pianos": /Greg Sullivan[\s\S]*CC BY 3\.0/,
      "VSCO-2-CE": /VSCO 2 Community Edition/, VCSL: /Versilian Community Sample Library/, "karoryfer-bigcat.cello": /bigcat cello/, "karoryfer.shinyguitar": /Shinyguitar/,
      "karoryfer.black-and-green-guitars": /Black And Green Guitars/, "karoryfer.growlybass": /Growlybass/, "dsmolken.double-bass": /D\. Smolken/,
      virtuosity_drums: /Virtuosity Drums/, "karoryfer.big-rusty-drums": /Big Rusty Drums/,
    };
    const used = new Set([...packs].flatMap((id) => readPack(new Uint8Array(readFileSync(`${DIR}${id}.bin`)).buffer).source.split(" + ").map((path) => path.split("/")[0]!)));
    expect([...used].sort()).toEqual(Object.keys(wanted).sort());
    for (const collection of used) expect(credits).toMatch(wanted[collection]!);
  });
  it("cada arquivo chega rápido ao navegador, e todos cabem em 40 MB", () => {
    const sizes = [...packs].map((id) => statSync(`${DIR}${id}.bin`).size);
    expect(Math.max(...sizes)).toBeLessThan(1.7 * 1024 * 1024);
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThan(40 * 1024 * 1024);
  });
  it.each(melodic)("%s: notas próximas, com medidas possíveis", (id) => {
    const bytes = readFileSync(`${DIR}${id}.bin`);
    const { notes } = readPack(new Uint8Array(bytes).buffer);
    // Mais de uma oitava, ou nenhuma melodia caberia; e nenhuma nota a mais de quatro semitons da gravação.
    expect(notes.at(-1)!.midi - notes[0]!.midi).toBeGreaterThan(12);
    notes.forEach((n, i) => {
      if (i > 0) { expect(n.midi - notes[i - 1]!.midi).toBeGreaterThan(0); expect(n.midi - notes[i - 1]!.midi).toBeLessThanOrEqual(7); }
      expect(Math.abs(n.cents)).toBeLessThan(50);
      expect(n.gain).toBeGreaterThan(0.1);
      expect(n.gain).toBeLessThan(12);
      if (n.loop) { expect(n.loop[0]).toBeGreaterThan(LOOP_FADE); expect(n.loop[1] - n.loop[0]).toBeGreaterThan(0.4); expect(n.loop[1]).toBeLessThan(5.2); }
      // Todo MP3 começa com o marcador de quadro ou com uma etiqueta ID3.
      expect(n.audio[0] === 0xff || String.fromCharCode(...n.audio.subarray(0, 3)) === "ID3").toBe(true);
    });
  });
  it("há duas baterias gravadas, e cada uma tem todas as forças e vezes de todas as peças", () => {
    expect(kits.sort()).toEqual(["acoustic_kit", "rock_kit"]);
    for (const id of kits) {
      const { notes } = readPack(new Uint8Array(readFileSync(`${DIR}${id}.bin`)).buffer);
      expect(notes.map((n) => n.midi)).toEqual(Array.from({ length: DRUMS.length * LAYERS.length * TAKES }, (_, i) => i));
      for (const n of notes) { expect(n.gain).toBeGreaterThan(0.1); expect(n.gain).toBeLessThan(12); expect(n.loop).toBeNull(); expect(n.cents).toBe(0); }
    }
  });
  it("a força escolhe a gravação da batida, e as repetidas se revezam", () => {
    const at = (velocity: number, nth = 0) => kitSlot("snare", velocity, nth);
    expect([0, 0.3, 0.59].map((v) => at(v))).toEqual([9, 9, 9]);
    expect([0.6, 0.83].map((v) => at(v))).toEqual([12, 12]);
    expect([0.84, 1].map((v) => at(v))).toEqual([15, 15]);
    expect([0, 1, 2, 3].map((nth) => at(1, nth))).toEqual([15, 16, 17, 15]);
    // Nenhuma batida cai no lugar de outra.
    const all = DRUMS.flatMap((drum) => LAYERS.flatMap((from) => [0, 1, 2].map((nth) => kitSlot(drum, from, nth))));
    expect(new Set(all).size).toBe(all.length);
    const beat = { ...emptySong(), parts: [part("drum_kit", { timbre: "rock_kit", hits: [hit("kick", 2, 0.9), hit("kick", 0, 0.9), hit("snare", 1, 0.5)] })] };
    expect(needsOf(beat.parts, beat, RATE).map((need) => [need.recording?.midi, need.sound && "kit" in need.sound && need.sound.drum])).toEqual([[6, "kick"], [9, "snare"], [7, "kick"]]);
  });
  it("cada nota pede o som certo, e o gravado leva junto o que o substitui", () => {
    expect(needOf("bar_piano", { midi: 60, drum: null }, RATE)).toEqual({ sound: { tone: "piano", midi: 60, rate: RATE }, recording: { timbre: "upright_piano", midi: 60, rate: RATE } });
    expect(needOf("violin", { midi: 60, drum: null }, RATE)).toEqual({ recording: { timbre: "violin", midi: 60, rate: RATE } });
    expect(needOf("chip_lead", { midi: 60, drum: null }, RATE)).toEqual({});
    expect(needOf("kit_808", { midi: null, drum: "kick" }, RATE)).toEqual({ sound: { kit: "kit_808", drum: "kick", rate: RATE } });
    const song = { ...emptySong(), parts: [part("pluck", { timbre: "harp", notes: [note("C4", 0)] })] };
    expect(needsOf(song.parts, song, RATE).every((need) => need.recording?.timbre === "harp")).toBe(true);
  });
  it("os nomes não se repetem dentro de um instrumento", () => {
    for (const instrument of INSTRUMENTS) { const labels = timbresOf(instrument).map((id) => TIMBRES[id].label); expect(new Set(labels).size).toBe(labels.length); }
  });
});
