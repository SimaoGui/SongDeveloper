export type * from "./types.ts";

export { Ear, type Listened } from "./ear.ts";
export { LIVE_FRAME_SIZE, livePitch, trackPitch } from "./pitch.ts";
export { detectNotes, notesFromPitch } from "./notes.ts";
export { detectHits, trainDrumProfile } from "./drums.ts";
export { CLEAN_RATE, NoiseFilter, onlySung, openRnnoise, type Rnnoise } from "./noise.ts";
export { hitsToLoop, notesToLoop, readingToLoop, tuningOffset } from "./align.ts";
export { findLaps, joinLaps, type Laps } from "./melody/laps.ts";
export { understandMelody, type Reading, type ReadingOptions, type ReadNote } from "./melody/understand.ts";
export { findTalk, SURE, type Span, type Talk } from "./talk.ts";
export { decodeWav, encodeWav } from "./wav.ts";
