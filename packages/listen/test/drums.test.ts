import { DRUMS } from "@songdev/core";
import type { DrumId } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { detectHits, trainDrumProfile } from "../src/index.ts";
import type { DetectedHit } from "../src/index.ts";
import { addNoise, beatbox, phrase, sing } from "./voice.ts";
import type { MouthHit, MouthSound } from "./voice.ts";

// Sons sintéticos são bem mais fáceis que os de uma pessoa. Estes testes pegam regressões;
// passar aqui é prova fraca de acerto com beatbox de verdade, que só as gravações da Fase 0 medem.

const EXPECTED: Record<MouthSound, DrumId> = { tum: "kick", pum: "kick", pa: "snare", ka: "snare", ts: "hihat_closed", tsss: "hihat_open" };

const groove = (sounds: MouthSound[], stepSec: number): MouthHit[] =>
  sounds.map((sound, i) => ({ sound, startSec: 0.25 + i * stepSec, level: i % 2 ? 0.6 : 1 }));

function score(found: DetectedHit[], played: MouthHit[]): { detected: number; right: number; extra: number } {
  let detected = 0, right = 0;
  for (const hit of played) {
    const match = found.find((f) => Math.abs(f.startSec - hit.startSec) < 0.03);
    if (!match) continue;
    detected++;
    if (match.drum === EXPECTED[hit.sound]) right++;
  }
  return { detected: detected / played.length, right: right / played.length, extra: found.length - detected };
}

describe("detectHits: boca sintética", () => {
  const pattern: MouthSound[] = ["tum", "ts", "pa", "ts", "pum", "tum", "ka", "ts", "tum", "ts", "pa", "tsss"];

  it.each([44100, 48000])("reconhece bumbo, caixa e chimbais a %i Hz, com vozes graves e agudas", (sampleRate) => {
    for (const voiceHz of [110, 160, 220]) {
      for (const snrDb of [35, 18]) {
        const played = groove(pattern, 0.4);
        const result = score(detectHits(beatbox(played, { sampleRate, voiceHz, snrDb, seed: voiceHz })), played);
        expect(result.detected, `voz ${voiceHz}, ruído ${snrDb}`).toBe(1);
        expect(result.right, `voz ${voiceHz}, ruído ${snrDb}`).toBeGreaterThanOrEqual(0.9);
        expect(result.extra).toBe(0);
      }
    }
  });

  it("separa batidas a cada 125 ms", () => {
    const played = groove(["tum", "ts", "pa", "ts", "tum", "ts", "ka", "ts"], 0.125);
    const result = score(detectHits(beatbox(played)), played);
    expect(result.detected).toBe(1);
    expect(result.right).toBeGreaterThanOrEqual(0.87);
    expect(result.extra).toBe(0);
  });

  it("dá nível relativo e confiança entre 0 e 1", () => {
    const hits = detectHits(beatbox([{ sound: "tum", startSec: 0.3, level: 1 }, { sound: "tum", startSec: 0.8, level: 0.3 }]));
    expect(hits).toHaveLength(2);
    expect(hits[0]!.level).toBeGreaterThan(hits[1]!.level * 2);
    for (const hit of hits) {
      expect(DRUMS).toContain(hit.drum);
      expect(hit.confidence).toBeGreaterThan(0);
      expect(hit.confidence).toBeLessThanOrEqual(1);
      expect(hit.level).toBeLessThanOrEqual(1);
    }
  });

  it("não vê batidas em silêncio nem em ruído contínuo", () => {
    expect(detectHits({ samples: new Float32Array(0), sampleRate: 48000 })).toEqual([]);
    expect(detectHits({ samples: new Float32Array(48000), sampleRate: 48000 })).toEqual([]);
    for (const seed of [1, 2, 3]) {
      const samples = new Float32Array(144000);
      addNoise(samples, 0.05, seed);
      expect(detectHits({ samples, sampleRate: 48000 })).toEqual([]);
    }
  });

  it("não divide uma nota sustentada em várias batidas", () => {
    expect(detectHits(sing([{ midi: 50, startSec: 0.3, durationSec: 1.5 }], { vibratoSemitones: 0.5 })).length).toBeLessThanOrEqual(1);
    expect(detectHits(sing(phrase([50, 50, 50], 0.4, "ta")))).toHaveLength(3);
  });

  it("ouve sílabas ligadas, sem silêncio entre elas", () => {
    for (const syllable of ["da", "la", "ta"] as const) {
      for (const stepSec of [0.25, 0.5]) {
        const count = Math.round(6 / stepSec);
        expect(detectHits(sing(phrase(Array<number>(count).fill(50), stepSec, syllable, 0.2), { tailSec: 0 })), `${syllable} a cada ${stepSec} s`).toHaveLength(count);
      }
    }
  });

  it("aceita gravação baixa e microfone com corrente contínua ou vibração", () => {
    const played = groove(pattern, 0.4);
    const clean = beatbox(played);
    for (const [gain, offset, rumble] of [[0.01, 0, 0], [0.1, 0.02, 0], [0.2, -0.02, 0], [0.2, 0, 0.03]] as const) {
      const samples = clean.samples.map((v, i) => v * gain + offset + rumble * Math.sin((2 * Math.PI * 8 * i) / clean.sampleRate));
      const result = score(detectHits({ ...clean, samples }), played);
      expect(result, `ganho ${gain}, deslocamento ${offset}, vibração ${rumble}`).toMatchObject({ detected: 1, extra: 0 });
      expect(result.right).toBeGreaterThanOrEqual(0.9);
    }
  });

  it("uma amostra inválida não apaga as batidas", () => {
    const played = groove(["tum", "pa", "ts"], 0.4);
    const rec = beatbox(played);
    rec.samples[100] = NaN;
    rec.samples[5000] = Infinity;
    expect(score(detectHits(rec), played).detected).toBe(1);
  });
});

describe("perfil da pessoa", () => {
  const repeat = (sound: MouthSound): MouthHit[] => groove(Array<MouthSound>(5).fill(sound), 0.5);
  const profile = trainDrumProfile([
    { drum: "kick", recording: beatbox(repeat("tum"), { seed: 21 }) },
    { drum: "snare", recording: beatbox(repeat("pa"), { seed: 22 }) },
    { drum: "hihat_closed", recording: beatbox(repeat("ts"), { seed: 23 }) },
  ]);

  it("guarda cada repetição e sobrevive a JSON", () => {
    expect(profile.version).toBe(1);
    expect(profile.examples).toHaveLength(15);
    expect(profile.examples.flatMap((e) => e.features).every(Number.isFinite)).toBe(true);
    const copy = JSON.parse(JSON.stringify(profile)) as typeof profile;
    expect(copy).toEqual(profile);
    const rec = beatbox(groove(["tum", "pa", "ts", "tum"], 0.4), { seed: 5 });
    expect(detectHits(rec, copy)).toEqual(detectHits(rec, profile));
  });

  it("reconhece os sons da pessoa", () => {
    const played = groove(["tum", "ts", "pa", "ts", "tum", "tum", "pa", "ts"], 0.35);
    expect(score(detectHits(beatbox(played, { seed: 33 }), profile), played)).toEqual({ detected: 1, right: 1, extra: 0 });
  });

  it("aprende um som que as regras chamariam de outra coisa", () => {
    const custom = trainDrumProfile([
      { drum: "tom", recording: beatbox(repeat("tum"), { seed: 41 }) },
      { drum: "clap", recording: beatbox(repeat("pa"), { seed: 42 }) },
    ]);
    const hits = detectHits(beatbox(groove(["tum", "pa", "tum", "pa"], 0.4), { seed: 43 }), custom);
    expect(hits.map((h) => h.drum)).toEqual(["tom", "clap", "tom", "clap"]);
  });

  it("com perfil incompleto, as regras respondem pelos sons que a pessoa não gravou", () => {
    const played = groove(["tum", "ts", "pa", "ts", "tum", "ts", "pa", "tsss"], 0.4);
    const rec = beatbox(played, { seed: 51 });
    const partial = (...drums: DrumId[]) => ({ ...profile, examples: profile.examples.filter((e) => drums.includes(e.drum)) });
    for (const drums of [["kick"], ["snare"], ["kick", "snare"], ["snare", "hihat_closed"]] as DrumId[][]) {
      const found = detectHits(rec, partial(...drums));
      // O "tsss" vira o chimbal que a pessoa gravou, quando ela gravou um.
      const right = found.filter((h, i) => h.drum === EXPECTED[played[i]!.sound] || (i === 7 && h.drum === "hihat_closed"));
      expect(right, `só ${drums.join(" e ")}`).toHaveLength(played.length);
    }
  });

  it("ignora exemplos estragados sem quebrar", () => {
    const rec = beatbox(groove(["tum", "pa", "ts"], 0.4));
    const byRules = detectHits(rec), good = profile.examples[0]!;
    const zeros = good.features.map(() => 0);
    const broken: unknown[] = [
      null, undefined, "x", {}, { version: 2, examples: profile.examples }, { version: 1 }, { version: 1, examples: null }, { version: 1, examples: { length: 3 } },
      { version: 1, examples: [null, 7, {}, { drum: "kick" }, { drum: "cowbell", features: zeros }, { drum: "kick", features: "abc" }] },
      { version: 1, examples: [{ drum: "kick", features: zeros.map(() => NaN) }, { drum: "snare", features: zeros.map(() => 1e300) }, { drum: "snare", features: zeros.map(String) }] },
    ];
    for (const value of broken) expect(detectHits(rec, value as typeof profile), JSON.stringify(value)).toEqual(byRules);
    const mixed = { version: 1, examples: [null, ...profile.examples, { drum: "cowbell", features: zeros }] } as unknown as typeof profile;
    expect(detectHits(rec, mixed)).toEqual(detectHits(rec, profile));
  });

  it("volta às regras quando o perfil está vazio ou não serve", () => {
    const rec = beatbox(groove(["tum", "pa"], 0.4));
    const byRules = detectHits(rec);
    expect(detectHits(rec, { version: 1, examples: [] })).toEqual(byRules);
    expect(detectHits(rec, { version: 1, examples: [{ drum: "tom", features: [1, 2] }] })).toEqual(byRules);
    expect(trainDrumProfile([{ drum: "kick", recording: { samples: new Float32Array(48000), sampleRate: 48000 } }]).examples).toEqual([]);
  });
});
