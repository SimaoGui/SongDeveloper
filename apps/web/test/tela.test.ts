import { emptySong, hasKey } from "@songdev/core";
import { SAMPLES } from "@songdev/phase0";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachSong, encodePcm16 } from "../src/audio/wav.ts";
import { isGuided, nextMissing, referenceSong, syllableSteps, totalBeats } from "../src/gravacoes/script.ts";
import { clickDelay } from "../src/mic/clicks.ts";
import { LiveBeat, liveNotes, liveVoice } from "../src/mic/live.ts";
import { optionsFor, useNoteEdit } from "../src/state/note-edit.ts";
import { ask, cancelRequest } from "../src/state/request.ts";
import { useSettings } from "../src/state/settings.ts";
import { dismissNotice, receive, useStudio } from "../src/state/studio.ts";
import { viewOf } from "../src/state/view.ts";
import { discardTake, waitingRequest } from "../src/state/take.ts";
import { useVoice, type SungTake } from "../src/state/voice-state.ts";
import { hasDrums } from "../src/state/voice.ts";
import { fileName, PROJECT } from "../src/studio/download.ts";
import { nearestNote } from "../src/studio/note-place.ts";
import { songIn } from "../src/studio/open.ts";
import { beatText, beatUnder } from "../src/studio/playhead.ts";
import { drumStaff, pitchStaff, rangeOf, voicePath } from "../src/studio/staff.ts";
import { readNumber } from "../src/ui/number.ts";
import { note, part } from "./songs.ts";

// Cada teste começa com um servidor novo.
afterEach(() => useStudio.setState({ revision: 0 }));

describe("arquivos", () => {
  const now = new Date(2026, 11, 3, 9, 5, 7);
  it("o nome diz o andamento, o tom e a hora, sem acento", () => {
    expect(fileName({ ...emptySong(), bpm: 90 }, now, ".wav")).toBe("loop 90 bpm 03-12 09h05m07.wav");
    expect(fileName({ ...emptySong(), key: { tonic: "C", mode: "major" }, keySet: true }, now, ".songdev")).toBe("loop 110 bpm Do maior 03-12 09h05m07.songdev");
  });
  it("lê a música do projeto e do WAV, e diz quando ela não está lá", async () => {
    const song = emptySong(), wav = encodePcm16([Float32Array.of(0, 0.5)], 44_100);
    expect(await songIn(new Blob([JSON.stringify({ app: PROJECT.app, song })]))).toEqual({ song });
    expect(await songIn(new Blob([attachSong(wav, song)]))).toEqual({ song });
    expect(await songIn(new Blob([wav]))).toBe("só som");
    for (const other of ["", "null", "[]", "{}", '{"song":{}}', "texto"]) expect(await songIn(new Blob([other]))).toBe("outro");
  });
});

describe("roteiro das gravações", () => {
  it("toda referência cabe em compassos inteiros e no loop que a toca", () => {
    for (const sample of SAMPLES.filter(isGuided)) {
      const beats = totalBeats(sample);
      expect(beats % 4).toBe(0);
      expect(referenceSong(sample, true).loopBars * 4).toBeGreaterThanOrEqual(beats);
      expect(referenceSong(sample, false).parts).toEqual([]);
    }
  });
  it("retoma na primeira que falta depois da atual, e dá a volta", () => {
    const [a, b, c] = SAMPLES;
    const list = [a!, b!, c!];
    expect(nextMissing(list, new Set(), null)).toBe(a);
    expect(nextMissing(list, new Set([b!.id]), a!.id)).toBe(c);
    expect(nextMissing(list, new Set([c!.id]), b!.id)).toBe(a);
    expect(nextMissing(list, new Set(list.map((s) => s.id)), a!.id)).toBeNull();
  });
  it("as sílabas caem nos seus tempos e o silêncio não vira sílaba", () => {
    expect(syllableSteps("tum – pá – | tum – pá –", 8)).toEqual([{ text: "tum", beat: 0 }, { text: "pá", beat: 2 }, { text: "tum", beat: 4 }, { text: "pá", beat: 6 }]);
  });
});

describe("medida do atraso", () => {
  const clicks = (delays: readonly number[]) => {
    const rate = 48_000, wave = Float32Array.from({ length: rate * 3 }, (_, i) => Math.sin(i * 12.9898) * 0.0005);
    [0.4, 1, 1.6, 2.2].forEach((time, i) => { const at = Math.round((time + delays[i]!) * rate); for (let k = 0; k < 400; k++) wave[at + k]! += 0.3 * Math.exp(-k / 90) * Math.cos(k * 0.2); });
    return clickDelay(wave, rate, [0.4, 1, 1.6, 2.2]);
  };
  it("acha o atraso comum aos cliques", () => { expect(clicks([0.083, 0.083, 0.083, 0.083])).toBeCloseTo(0.083, 3); });
  it("desconfia quando cada clique chega em um momento", () => { expect(clicks([0.02, 0.11, 0.2, 0.3])).toBeNull(); });
  it("silêncio não é medida", () => { expect(clickDelay(new Float32Array(150_000), 48_000, [0.4, 1, 1.6])).toBeNull(); });
});

describe("pauta", () => {
  it("abre espaço para o que precisa caber, com folga dos dois lados", () => {
    expect(rangeOf([60, 64.4], 2, 5)).toEqual({ low: 58, high: 67 });
    const { low, high } = rangeOf([60], 1, 11);
    expect(high - low + 1).toBe(11);
    expect(low).toBeLessThan(60);
    expect(high).toBeGreaterThan(60);
    expect(rangeOf([], 1, 11).high).toBeGreaterThan(rangeOf([], 1, 11).low);
  });
  it("só as notas do tom ganham linha, e a tônica se destaca", () => {
    const { rows, at } = pitchStaff({ low: 57, high: 69 }, { tonic: "A", mode: "minor" });
    expect(rows.map((r) => r.label)).toEqual(["Lá4", "Sol4", "Fá4", "Mi4", "Ré4", "Dó4", "Si3", "Lá3"]);
    expect(rows.filter((r) => r.tonic).map((r) => r.midi)).toEqual([69, 57]);
    expect(at(69)).toBeLessThan(at(57));
  });
  it("com muitas oitavas, sobram só as notas do acorde do tom", () => {
    const { rows } = pitchStaff({ low: 36, high: 84 }, { tonic: "C", mode: "major" });
    expect(new Set(rows.map((r) => r.label.replace(/\d/, "")))).toEqual(new Set(["Dó", "Mi", "Sol"]));
  });
  it("a batida mostra os três sons de sempre e os outros que apareceram", () => {
    expect(drumStaff([]).rows.map((r) => r.label)).toEqual(["Chimbal", "Caixa", "Bumbo"]);
    expect(drumStaff(["clap"]).rows).toHaveLength(4);
  });
  it("a linha da voz quebra entre um pedaço e outro", () => {
    expect(voicePath([[[0, 60], [1, 62]], [[2, 60], [4, 60]]], 4, (midi) => midi)).toBe("M0.0 600.0L250.0 620.0M500.0 600.0L1000.0 600.0");
  });
  it("o tom só vale depois de escolhido, de definido pelo canto ou de haver notas escritas nele", () => {
    expect(hasKey(emptySong())).toBe(false);
    expect(hasKey({ ...emptySong(), keySet: true })).toBe(true);
    expect(hasKey({ ...emptySong(), parts: [part("piano", { notes: [note("A3", 0)] })] })).toBe(true);
    expect(hasKey({ ...emptySong(), parts: [part("piano", { source: "canto", notes: [note("A3", 0)] })] })).toBe(false);
  });
});

describe("voz ao vivo", () => {
  const minor = { tonic: "A", mode: "minor" } as const;
  /** Uma medida a cada 0,05 batida. `null` é silêncio. */
  const points = (...midis: (number | null)[]) => midis.map((midi, i) => ({ beat: i * 0.05, pass: 0, midi, level: 0.4 }));
  const many = (midi: number | null, times: number) => Array.from({ length: times }, () => midi);
  it("cada altura firme vira uma nota do tom, e o deslize até ela não", () => {
    const heard = liveNotes(points(...many(57.2, 10), 58, 59, ...many(60.3, 10), null, null, null, ...many(63.6, 8)), minor);
    expect(heard.map((n) => n.midi)).toEqual([57, 60, 64]);
    expect(heard[1]!.from).toBeLessThan(heard[1]!.to);
  });
  it("um estalo curto não vira nota, e uma falha de uma medida não quebra a nota", () => {
    expect(liveNotes(points(60, 60, null, null, null), null)).toEqual([]);
    expect(liveNotes(points(...many(60, 6), null, ...many(60, 6), null, null), null)).toHaveLength(1);
  });
  it("a linha da voz quebra no silêncio e nos saltos de oitava do detector", () => {
    expect(liveVoice(points(60, 60.2, null, 62, 62.1, 74, 74.1)).map((piece) => piece.length)).toEqual([2, 2, 2]);
  });
  it("cada som da boca vira a sua batida, uma vez só", () => {
    const tone = (hz: number) => Float32Array.from({ length: 960 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / 48_000));
    const beat = new LiveBeat();
    for (const [at, hz] of [[0, 90], [1, 1200], [2, 6000]] as const) {
      for (let k = 0; k < 10; k++) beat.hear(at + k * 0.03, 0, k < 4 ? 0.6 - k * 0.1 : 0.05, tone(hz), 48_000);
    }
    expect(beat.hits.map((h) => [h.beat, h.drum])).toEqual([[0, "kick"], [1, "snare"], [2, "hihat_closed"]]);
  });
  it("as trocas de uma nota são ela, a que saiu da boca e as vizinhas no tom", () => {
    expect(optionsFor({ pitch: "A4", sungHz: 415.3 }, minor)).toEqual(["A4", "G#4", "G4"]);
    expect(optionsFor({ pitch: "A4" }, minor)).toEqual(["A4", "G4", "B4"]);
    expect(optionsFor({ pitch: "C4" }, { tonic: "C", mode: "major" })).toEqual(["C4", "B3", "D4"]);
  });
  it("o palco mostra uma coisa só", () => {
    expect([viewOf("idle", null, false), viewOf("talking", null, true), viewOf("opening-song", null, true), viewOf("counting", null, false), viewOf("singing", null, true), viewOf("analysing", null, true)])
      .toEqual(["comeco", "faixas", "contagem", "contagem", "canto", "contagem"]);
  });
});

describe("campos e cliques", () => {
  it("campo vazio ou sem número não vira o mínimo", () => {
    const bpm = { min: 50, max: 220 };
    expect(["", "  ", "abc", "-"].map((text) => readNumber(text, bpm))).toEqual([null, null, null, null]);
    expect(["128", " 90 ", "99,6", "0", "999"].map((text) => readNumber(text, bpm))).toEqual([128, 90, 100, 50, 220]);
  });
  it("o clique perto vale para a nota mais próxima, e longe não vale", () => {
    const boxes = [{ left: 0, right: 20, top: 40, bottom: 48 }, { left: 30, right: 34, top: 20, bottom: 28 }];
    expect(nearestNote(boxes, 10, 44)).toBe(0);
    expect(nearestNote(boxes, 38, 30)).toBe(1);
    expect(nearestNote(boxes, 120, 44)).toBeNull();
    expect(nearestNote([], 0, 0)).toBeNull();
  });
});

describe("barra de tocar", () => {
  const ruler = { left: 100, width: 800 };
  it("para onde o ponteiro está e gruda na batida que estiver perto", () => {
    expect(beatUnder(425, ruler, 16)).toBe(6.5);
    expect(beatUnder(404, ruler, 16)).toBe(6);
    expect(beatUnder(396, ruler, 16)).toBe(6);
    // Em uma régua apertada, ainda dá para parar entre duas batidas.
    expect(beatUnder(100 + 6.5 * 10, { left: 100, width: 320 }, 32)).toBe(6.5);
  });
  it("não sai do loop", () => {
    expect(beatUnder(20, ruler, 16)).toBe(0);
    expect(beatUnder(900, ruler, 16)).toBe(15.75);
    expect(beatUnder(5000, ruler, 16)).toBe(15.75);
  });
  it("diz a posição como o músico conta", () => {
    expect([0, 6.5, 15.75].map(beatText)).toEqual(["compasso 1, tempo 1", "compasso 2, tempo 3,5", "compasso 4, tempo 4,75"]);
  });
});

describe("nota em correção", () => {
  const lane = (...pitches: string[]) => part("piano", { id: "p", notes: pitches.map((pitch) => note(pitch, "C4 E4 G4 B4".split(" ").indexOf(pitch))) });
  let revision = 100;
  const show = (...pitches: string[]) => receive({ song: { ...emptySong(), parts: [lane(...pitches)] }, revision: ++revision, canUndo: false, canRedo: false });
  it("continua sendo ela quando a música muda por fora, e a barra fecha se ela sair", () => {
    show("E4", "G4", "B4");
    useNoteEdit.setState({ draft: { id: 1, partId: "p", index: 1, startBeat: 2, pitch: "G4", semitones: 0, sent: 0, sungHz: null, options: [] } });
    show("C4", "E4", "G4", "B4");
    expect(useNoteEdit.getState().draft).toMatchObject({ index: 2, pitch: "G4" });
    show("C4", "E4", "B4");
    expect(useNoteEdit.getState().draft).toBeNull();
  });
});

describe("pedido e canto", () => {
  const take = (after: number) => ({ after, capture: { notes: [note("A3", 0)], hits: [] } }) as unknown as SungTake;
  const reply = (body: object, status = 200) => vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify(body), { status })));
  afterEach(() => { vi.unstubAllGlobals(); useVoice.setState({ take: null, request: null }); });

  it("um erro no meio da conferência fica registrado depois do canto, que continua lá", async () => {
    const mine = take(useStudio.getState().log.at(-1)?.id ?? 0);
    useVoice.setState({ take: mine });
    reply({ error: "O Helium não respondeu." }, 502);
    expect(await ask({ text: "coloca isso como baixo" })).toBe(false);
    expect(useVoice.getState().take).toBe(mine);
    const last = useStudio.getState().log.at(-1)!;
    expect(last).toMatchObject({ say: "O Helium não respondeu.", failed: true });
    expect(last.id).toBeGreaterThan(mine.after);
  });
  it("cancelar o pedido devolve o que a pessoa ia cantar", async () => {
    useSettings.setState({ singMode: "melodia" });
    reply({ song: emptySong(), revision: 999, canUndo: false, canRedo: false, actions: [], say: "Mostre a batida.", needsCapture: "beat", brain: "offline", latencyMs: 1 });
    await ask({ text: "quero uma bateria assim" });
    expect(useSettings.getState().singMode).toBe("batida");
    cancelRequest();
    expect([useSettings.getState().singMode, useVoice.getState().request]).toEqual(["melodia", null]);
  });
  it("descartar o canto joga fora a fala que veio com ele, mas não o pedido que já esperava", async () => {
    const waiting = { text: "quero um teclado assim" };
    useVoice.setState({ take: { ...take(0), waiting }, request: { ...waiting, audio: { mimeType: "audio/wav", base64: "AAAA" } } });
    discardTake();
    expect(useVoice.getState()).toMatchObject({ take: null, request: waiting });
    // Com um canto na tela, o pedido que o app mandou esperar outro canto sobrevive ao próximo.
    useVoice.setState({ take: { ...take(0), waiting: null }, request: null });
    reply({ song: emptySong(), revision: 1000, canUndo: false, canRedo: false, actions: [], say: "Mostre a batida.", needsCapture: "beat", brain: "offline", latencyMs: 1 });
    await ask({ text: "quero uma bateria assim" });
    expect(waitingRequest()).toEqual({ text: "quero uma bateria assim" });
    cancelRequest();
  });
  it("o aviso de servidor desligado não sai enquanto ele não volta", () => {
    useStudio.setState({ status: "unreachable", notice: "desligado" });
    dismissNotice();
    expect(useStudio.getState().notice).toBe("desligado");
    useStudio.setState({ status: "ready" });
    dismissNotice();
    expect(useStudio.getState().notice).toBeNull();
  });
});

describe("guia do canto", () => {
  const song = { ...emptySong(), parts: [part("drum_kit", { id: "bateria", hits: [{ drum: "kick", startBeat: 0, velocity: 1 }] })] };
  const divided = { ...song, sections: [{ id: "intro", name: "Introdução", bars: 4, silent: ["bateria"] }, { id: "verso", name: "Verso", bars: 4, silent: [] }] };
  const at = (section: string | null, only: string | null = null) => ({ only, place: () => ({ turn: { start: 0, beats: 16, section, nth: 0, silent: [] }, beat: 0 }) }) as unknown as Parameters<typeof hasDrums>[1];
  it("só dispensa o clique onde a bateria toca", () => {
    expect(hasDrums(song, at(null), false)).toBe(true);
    expect(hasDrums(divided, at("intro"), false)).toBe(false);
    expect(hasDrums(divided, at("verso"), false)).toBe(true);
  });
  it("com a música já tocando, vale o que ainda vem pela frente", () => {
    expect(hasDrums(divided, at("verso"), true)).toBe(false);
    expect(hasDrums(divided, at("verso", "verso"), true)).toBe(true);
  });
});

describe("respostas do servidor", () => {
  it("uma resposta atrasada não apaga o que já está na tela", () => {
    const view = (revision: number, bpm: number) => ({ song: { ...emptySong(), bpm }, revision, canUndo: false, canRedo: false });
    receive(view(10, 100));
    receive(view(12, 120));
    receive(view(11, 110));
    expect(useStudio.getState().song.bpm).toBe(120);
    receive(view(12, 121));
    expect(useStudio.getState()).toMatchObject({ revision: 12, song: { bpm: 121 } });
  });
});
