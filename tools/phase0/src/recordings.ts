import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { decodeWav, detectHits, detectNotes, onlySung, openRnnoise, removeNoise, trainDrumProfile, type DrumProfile, type Recording } from "@songdev/listen";
import { SAMPLES, type Sample } from "./manifest.ts";
import { scoreHits, scoreNotes, type BeatSample, type HeardHit, type HeardNote, type HitScore, type MelodySample, type NoteScore } from "./score.ts";

/** Passa as gravações pelo detector. heard null = ainda não foi gravada. */
export interface MelodyResult { sample: MelodySample; result: { heard: HeardNote[]; score: NoteScore; detectMs: number } | null }
export interface BeatRun { heard: HeardHit[]; score: HitScore }
export interface BeatResult { sample: BeatSample; result: { plain: BeatRun; calibrated: BeatRun | null; detectMs: number } | null }
export interface BeatsReport { results: BeatResult[]; calibrated: string[]; notCalibrated: string[]; calibrationError?: string }

export const samplesOf = <K extends Sample["kind"]>(kind: K): Extract<Sample, { kind: K }>[] =>
  SAMPLES.filter((s): s is Extract<Sample, { kind: K }> => s.kind === kind);

export function readSample(dir: string, id: string): Uint8Array | null {
  const file = join(dir, `${id}.wav`);
  return existsSync(file) ? new Uint8Array(readFileSync(file)) : null;
}

function readRecording(dir: string, id: string): Recording | null {
  const bytes = readSample(dir, id);
  if (!bytes) return null;
  try {
    return decodeWav(bytes);
  } catch (error) {
    throw new Error(`não consegui ler ${id}.wav: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function timed<T>(run: () => T): { value: T; ms: number } {
  const startedAt = performance.now();
  const value = run();
  return { value, ms: performance.now() - startedAt };
}

/** As melodias passam pelo mesmo supressor de ruído do app. */
export async function evaluateMelodies(dir: string): Promise<MelodyResult[]> {
  const rnnoise = await openRnnoise(readFileSync(createRequire(import.meta.url).resolve("simple-rnnoise-wasm/rnnoise.wasm")));
  return samplesOf("melodia").map((sample) => {
    const recording = readRecording(dir, sample.id);
    if (!recording) return { sample, result: null };
    const { value: heard, ms: detectMs } = timed(() => { const clean = removeNoise(rnnoise, recording); return onlySung(detectNotes(clean.recording), clean.voice); });
    return { sample, result: { heard, score: scoreNotes(sample, heard), detectMs } };
  });
}

export function evaluateBeats(dir: string): BeatsReport {
  const calibrations = samplesOf("calibracao").map((sample) => ({ sample, recording: readRecording(dir, sample.id) }));
  const examples = calibrations.flatMap(({ sample, recording }) => (recording ? [{ drum: sample.drum, recording }] : []));
  let profile: DrumProfile | null = null;
  let calibrationError: string | undefined;
  try {
    if (examples.length > 0) profile = trainDrumProfile(examples);
  } catch (error) {
    // Uma calibração ruim não impede de medir o detector sem ela.
    calibrationError = error instanceof Error ? error.message : String(error);
  }
  const results = samplesOf("batida").map((sample): BeatResult => {
    const recording = readRecording(dir, sample.id);
    if (!recording) return { sample, result: null };
    const run = (heard: HeardHit[]): BeatRun => ({ heard, score: scoreHits(sample, heard) });
    const plain = timed(() => detectHits(recording));
    const calibrated = profile && timed(() => detectHits(recording, profile));
    return { sample, result: { plain: run(plain.value), calibrated: calibrated && run(calibrated.value), detectMs: (calibrated ?? plain).ms } };
  });
  return {
    results,
    ...(calibrationError !== undefined ? { calibrationError } : {}),
    calibrated: profile ? calibrations.filter((c) => c.recording).map((c) => c.sample.id) : [],
    notCalibrated: calibrations.filter((c) => !c.recording).map((c) => c.sample.id),
  };
}
