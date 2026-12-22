import { HitSchema, isInKey, midiToHz, NoteSchema, pitchToMidi } from "@songdev/core";
import type { Key } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { hitsToLoop, notesToLoop, tuningOffset } from "../src/index.ts";
import type { AlignOptions, DetectedHit, DetectedNote } from "../src/index.ts";
import { random } from "./voice.ts";

/** A 120 BPM, 1 segundo são 2 batidas. */
const options = (extra: Partial<AlignOptions> = {}): AlignOptions =>
  ({ bpm: 120, loopBeats: 16, startBeat: 0, anchor: "loop", grid: 0.25, strength: 1, ...extra });
const sung = (midi: number, startSec: number, durationSec: number, level = 0.8): DetectedNote =>
  ({ midi, hz: midiToHz(midi), startSec, durationSec, confidence: 0.9, level });
const hit = (drum: DetectedHit["drum"], startSec: number, level = 0.8): DetectedHit => ({ drum, startSec, confidence: 0.9, level });
const A_MINOR: Key = { tonic: "A", mode: "minor" };

describe("notesToLoop", () => {
  it("converte segundos em batidas, cola na grade e guarda a frequência cantada", () => {
    const notes = notesToLoop([sung(57.2, 0.02, 0.47), sung(59.9, 0.53, 0.98)], options());
    expect(notes).toMatchObject([
      { pitch: "A3", startBeat: 0, beats: 1 },
      { pitch: "C4", startBeat: 1, beats: 2 },
    ]);
    expect(notes[0]!.sungHz).toBeCloseTo(midiToHz(57.2), 6);
  });

  it("mistura tempo cantado e grade conforme a força", () => {
    const start = (strength: number) => notesToLoop([sung(57, 0.55, 0.2)], options({ strength }))[0]!;
    expect(start(0)).toMatchObject({ startBeat: 1.1, beats: 0.4 });
    expect(start(0.5)).toMatchObject({ startBeat: 1.05, beats: 0.45 });
    expect(start(1)).toMatchObject({ startBeat: 1, beats: 0.5 });
  });

  it("nunca deixa uma nota curta virar duração zero", () => {
    expect(notesToLoop([sung(57, 0, 0.03)], options())[0]!.beats).toBe(0.25);
    expect(notesToLoop([sung(57, 0, 0.03)], options({ strength: 0 }))[0]!.beats).toBeCloseTo(0.06, 6);
  });

  describe("virada do loop", () => {
    it("leva quem cantou um pouco antes do fim para o tempo 0, com qualquer força", () => {
      for (const strength of [0, 0.5, 1]) {
        const [note] = notesToLoop([sung(57, 0.48, 0.5)], options({ startBeat: 15, strength }));
        expect(note!.startBeat, `força ${strength}`).toBe(0);
      }
    });

    it("leva quem cantou menos de meia grade antes do tempo 0 para o tempo 0", () => {
      for (const strength of [0, 0.5, 1]) {
        expect(notesToLoop([sung(57, 0, 0.5)], options({ startBeat: -0.1, strength }))[0]!.startBeat).toBe(0);
      }
      expect(notesToLoop([sung(57, 0, 0.5)], options({ startBeat: -0.2 }))[0]!.startBeat).toBe(15.75);
    });

    it("dá a volta quando a gravação começa no meio do loop", () => {
      const notes = notesToLoop([sung(57, 0, 0.5), sung(60, 1, 0.5), sung(62, 2, 0.5)], options({ startBeat: 14 }));
      expect(notes.map((n) => [n.pitch, n.startBeat])).toEqual([["C4", 0], ["D4", 2], ["A3", 14]]);
    });

    it("corta a nota que passaria do fim do loop", () => {
      expect(notesToLoop([sung(57, 0, 5)], options({ startBeat: 15 }))[0]).toMatchObject({ startBeat: 15, beats: 1 });
      expect(notesToLoop([sung(57, 0, 60)], options())[0]).toMatchObject({ startBeat: 0, beats: 16 });
    });
  });

  describe("gravação que começou na contagem (fromStart)", () => {
    // 0,15 s antes do tempo 0. A tela pode mandar a posição negativa ou já dobrada para dentro do loop.
    const countIn = [{ startBeat: -0.3, fromStart: true }, { startBeat: 15.7, fromStart: true }];

    it("leva a primeira nota adiantada para o tempo 0 e mantém onde ela acaba", () => {
      for (const extra of countIn) {
        for (const earlySec of [0, 0.03, 0.08, 0.13]) {
          const first = sung(60, 0.15 - earlySec, 0.5 + earlySec);
          const notes = notesToLoop([first, sung(64, 0.65, 0.5)], options(extra));
          expect(notes.map((n) => [n.pitch, n.startBeat, n.beats]), `adiantada ${earlySec} s`).toEqual([["C4", 0, 1], ["E4", 1, 1]]);
        }
      }
      // Sem a opção, quem entrou cedo demais é o fim da volta anterior.
      expect(notesToLoop([sung(60, 0.02, 0.63)], options({ startBeat: -0.3 }))[0]!.startBeat).toBe(15.75);
    });

    it("não perde uma nota curta que acabou antes do tempo 0, mas ignora o que veio durante a contagem", () => {
      expect(notesToLoop([sung(60, 0.01, 0.1)], options(countIn[0]))[0]).toMatchObject({ pitch: "C4", startBeat: 0, beats: 0.25 });
      const notes = notesToLoop([sung(50, 0.5, 0.2), sung(60, 2, 0.5)], options({ startBeat: -4, fromStart: true }));
      expect(notes.map((n) => [n.pitch, n.startBeat])).toEqual([["C4", 0]]);
    });

    it("continua dando a volta no fim do loop", () => {
      const notes = notesToLoop([sung(60, 0.15, 0.5), sung(64, 9.15, 0.5)], options(countIn[0]));
      expect(notes.map((n) => [n.pitch, n.startBeat])).toEqual([["C4", 0], ["E4", 2]]);
    });

    it("vale também para as batidas", () => {
      for (const extra of countIn) {
        const hits = hitsToLoop([hit("kick", 0.02), hit("snare", 0.65)], options(extra));
        expect(hits.map((h) => [h.drum, h.startBeat])).toEqual([["kick", 0], ["snare", 1]]);
      }
      expect(hitsToLoop([hit("snare", 0.5), hit("kick", 1.9)], options({ startBeat: -4, fromStart: true })).map((h) => h.drum)).toEqual(["kick"]);
      expect(hitsToLoop([hit("kick", 0.02)], options({ startBeat: -0.3 }))[0]!.startBeat).toBe(15.75);
    });
  });

  it("ancora no primeiro som, ignora startBeat e deixa de fora o que passa do loop", () => {
    const notes = notesToLoop([sung(57, 1.37, 0.5), sung(60, 1.87, 0.5), sung(62, 9.4, 0.5)], options({ anchor: "first-event", startBeat: 7.3 }));
    expect(notes.map((n) => [n.pitch, n.startBeat])).toEqual([["A3", 0], ["C4", 1]]);
  });

  it("corta a nota anterior quando a próxima entra, e fica com a mais longa no mesmo instante", () => {
    const overlapping = notesToLoop([sung(57, 0, 1), sung(60, 0.5, 0.5)], options());
    expect(overlapping).toMatchObject([{ pitch: "A3", beats: 1 }, { pitch: "C4", startBeat: 1, beats: 1 }]);
    const same = notesToLoop([sung(57, 0, 0.1), sung(60, 0.05, 0.6)], options({ grid: 0.5 }));
    expect(same).toHaveLength(1);
    expect(same[0]).toMatchObject({ pitch: "C4", startBeat: 0 });
  });

  it("leva para o tom só quando ele é dado", () => {
    const notes = [sung(58, 0, 0.5), sung(61.1, 0.5, 0.5), sung(66, 1, 0.5)];
    for (const note of notesToLoop(notes, options({ key: A_MINOR }))) expect(isInKey(pitchToMidi(note.pitch)!, A_MINOR)).toBe(true);
    expect(notesToLoop(notes, options()).map((n) => n.pitch)).toEqual(["A#3", "C#4", "F#4"]);
  });

  it("devolve notas válidas e em ordem mesmo com entradas estranhas", () => {
    const strange = [
      sung(200, 0, 0.5), sung(-20, 1, 0.5), sung(NaN, 2, 0.5), sung(60, NaN, 0.5), sung(60, 3, -1), sung(60, 4, 0),
      sung(64, 7.3, 0.4, NaN), sung(65, 40.1, 0.4, 9), { ...sung(67, 5, 0.4), hz: NaN },
    ];
    for (const strength of [0, 0.6, 1]) {
      const notes = notesToLoop(strange, options({ strength, startBeat: -3.4 }));
      expect(notes).toHaveLength(5);
      for (const note of notes) {
        expect(NoteSchema.safeParse(note).success, JSON.stringify(note)).toBe(true);
        expect(note.startBeat + note.beats).toBeLessThanOrEqual(16 + 1e-6);
      }
      expect(notes.map((n) => n.startBeat)).toEqual(notes.map((n) => n.startBeat).sort((a, b) => a - b));
    }
    expect(notesToLoop([], options())).toEqual([]);
  });

  it("recusa opções impossíveis", () => {
    expect(() => notesToLoop([sung(57, 0, 1)], options({ bpm: 0 }))).toThrow(/BPM/);
    expect(() => notesToLoop([sung(57, 0, 1)], options({ loopBeats: 0 }))).toThrow(/loop/);
  });
});

describe("desafinação constante", () => {
  const melody = [57, 60, 64, 62, 60, 59, 57];
  /** Pequenos erros de nota para nota, como em uma pessoa. */
  const wobble = [0.04, -0.06, 0.05, 0, -0.03, 0.06, -0.05];
  const shifted = (shift: number): DetectedNote[] => melody.map((midi, i) => sung(midi + shift + wobble[i]!, i * 0.5, 0.45));
  const midis = (notes: DetectedNote[], key?: Key): number[] => notesToLoop(notes, options({ key })).map((n) => pitchToMidi(n.pitch)!);
  const intervals = (values: number[]): number[] => values.slice(1).map((v, i) => v - values[i]!);
  const shifts = Array.from({ length: 21 }, (_, i) => -0.5 + i * 0.05);

  it("mantém os intervalos com qualquer desvio de -0,5 a +0,5, com e sem tom", () => {
    for (const shift of shifts) {
      expect(intervals(midis(shifted(shift))), `desvio ${shift}`).toEqual(intervals(melody));
      expect(midis(shifted(shift), A_MINOR), `desvio ${shift} no tom`).toEqual(melody);
    }
  });

  it("não mexe em melodia afinada e guarda o Hz medido", () => {
    expect(tuningOffset(shifted(0))).toBe(0);
    expect(midis(shifted(0))).toEqual(melody);
    const notes = shifted(0.45);
    expect(notesToLoop(notes, options()).map((n) => n.sungHz)).toEqual(notes.map((n) => n.hz));
  });

  it("não corrige notas espalhadas nem menos de três notas", () => {
    const scattered = [57.1, 60.45, 63.8, 62.3, 59.65, 58.95].map((midi, i) => sung(midi, i * 0.5, 0.45));
    expect(tuningOffset(scattered)).toBe(0);
    expect(midis(scattered)).toEqual(scattered.map((n) => Math.round(n.midi)));
    expect(tuningOffset([sung(57.4, 0, 1), sung(60.4, 1, 1)])).toBe(0);
  });

  it("com o tom, corrige o desvio mesmo quando cada nota também erra um pouco", () => {
    // Amador simulado: 12 notas, todas deslocadas igual e cada uma com seu erro.
    const next = random(3), gauss = (): number => Math.sqrt(-2 * Math.log(next() + 1e-12)) * Math.cos(2 * Math.PI * next());
    const phrase = [57, 59, 60, 62, 64, 65, 64, 62, 60, 59, 60, 57];
    const share = (shift: number, error: number): number => {
      let right = 0;
      for (let take = 0; take < 40; take++) {
        const notes = phrase.map((midi, i) => sung(midi + shift + error * gauss(), i * 0.5, 0.45));
        midis(notes, A_MINOR).forEach((midi, i) => { if (midi === phrase[i]) right++; });
      }
      return right / phrase.length / 40;
    };
    for (const shift of [-0.5, -0.4, 0.4, 0.5]) expect(share(shift, 0.2), `desvio ${shift}`).toBeGreaterThan(0.97);
    // Quem está afinado na média e só oscila não pode sair muito pior do que entrou (97% sem correção).
    expect(share(0, 0.3)).toBeGreaterThan(0.93);
  });

  it("mantém a sétima elevada do tom menor em qualquer desvio", () => {
    const withLeadingTone = [69, 68, 69, 71, 72, 68, 69];
    for (const shift of shifts) {
      const notes = withLeadingTone.map((midi, i) => sung(midi + shift + wobble[i]!, i * 0.5, 0.45));
      expect(midis(notes, A_MINOR), `desvio ${shift}`).toEqual(withLeadingTone);
    }
  });

  it("com o tom, não puxa a melodia por causa de uma nota de passagem fora dele", () => {
    expect(midis([57, 60, 60.45, 62, 64, 57].map((midi, i) => sung(midi, i * 0.5, 0.45)), A_MINOR)).toEqual([57, 60, 60, 62, 64, 57]);
    expect(tuningOffset([sung(57.4, 0, 1), sung(60.4, 1, 1)], A_MINOR)).toBe(0);
  });

  it("não deixa uma única nota longa decidir por todas", () => {
    expect(tuningOffset([sung(57.4, 0, 8), sung(60, 8, 0.2), sung(62.8, 9, 0.2)])).toBe(0);
  });
});

describe("hitsToLoop", () => {
  it("junta a mesma peça no mesmo ponto da grade e fica com a mais forte", () => {
    const hits = hitsToLoop([hit("kick", 0, 0.2), hit("kick", 0.04, 1), hit("snare", 0.02), hit("kick", 0.5)], options());
    expect(hits.map((h) => [h.drum, h.startBeat])).toEqual([["kick", 0], ["snare", 0], ["kick", 1]]);
    expect(hits[0]!.velocity).toBe(1);
  });

  it("junta duplicatas também quando a força mantém o tempo tocado", () => {
    expect(hitsToLoop([hit("kick", 0.5), hit("kick", 0.54)], options({ strength: 0 }))).toHaveLength(1);
  });

  it("dá a volta no loop e trata quem adianta o tempo 0", () => {
    const hits = hitsToLoop([hit("kick", 0.47), hit("snare", 1), hit("hihat_closed", 9)], options({ startBeat: 15 }));
    expect(hits.map((h) => [h.drum, h.startBeat])).toEqual([["kick", 0], ["snare", 1], ["hihat_closed", 1]]);
    expect(hitsToLoop([hit("kick", 0)], options({ startBeat: -0.12, strength: 0.3 }))[0]!.startBeat).toBe(0);
  });

  it("aceita grade de tercina", () => {
    const hits = hitsToLoop([hit("kick", 0), hit("snare", 0.17), hit("snare", 0.33)], options({ grid: 1 / 3 }));
    expect(hits.map((h) => h.startBeat)).toEqual([0, 0.333333, 0.666667]);
  });

  it("devolve batidas válidas, com volume musical e em ordem", () => {
    const hits = hitsToLoop([hit("snare", 3.1, 0), hit("kick", 1.2, 1), hit("clap", 7.97, NaN), hit("tom", NaN)], options({ strength: 0.7 }));
    expect(hits).toHaveLength(3);
    for (const h of hits) expect(HitSchema.safeParse(h).success).toBe(true);
    expect(Math.min(...hits.map((h) => h.velocity))).toBeGreaterThanOrEqual(0.3);
    expect(hits.map((h) => h.startBeat)).toEqual(hits.map((h) => h.startBeat).sort((a, b) => a - b));
  });
});
