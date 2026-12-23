import { beatsToSeconds, guessKey, hzToMidi, LOOP_BARS, pitchToMidi, midiToPitch, secondsToBeats, type Capture, type Hit, type Key, type Note, type VoiceLine } from "@songdev/core";
import { detectHits, findLaps, findTalk, hitsToLoop, joinLaps, notesToLoop, readingToLoop, understandMelody, type DetectedHit, type DetectedNote, type DrumProfile, type Listened, type PitchFrame, type Reading, type Recording, type Talk } from "@songdev/listen";

export type SingMode = "melodia" | "batida";
/** Quanto o app mexe no que foi cantado: só arredonda, leva para o tom ou procura a melodia que a pessoa quis cantar. */
export const HELPS = ["cantei", "leve", "inteligente"] as const;
export type Help = (typeof HELPS)[number];

/** O que o detector mediu e as melodias que ele entendeu, antes de encaixar no loop. Mudar o encaixe não exige medir de novo. */
export interface Heard {
  mode: SingMode;
  notes: DetectedNote[];
  hits: DetectedHit[];
  readings: Reading[];
  /** O caminho da voz em cada nota: segundos desde o começo dela e altura em semitons. */
  curves: [seconds: number, midi: number][][];
  /** Quantas vezes a pessoa cantou a mesma frase. Com `joined`, `notes` é a média das voltas, e `curves`, a voz da primeira. */
  laps: number;
  joined: boolean;
  /** Onde a pessoa falou e onde cantou. Só existe se ela falou: "quero uma guitarra assim: da da da". */
  talk?: Talk;
  /** A gravação sem o ruído, para a pessoa ouvir. Não existe se o supressor estava desligado. */
  clean?: Recording;
}

/** Onde a gravação cai na música. */
export interface Placing {
  bpm: number;
  loopBeats: number;
  /** Batida do loop na primeira amostra. Pode ser negativa: a gravação começa um pouco antes do tempo 0. */
  startBeat: number;
  /** A gravação começou na contagem: o som de antes do tempo 0 não é canto, e quem entrou adiantado conta como tempo 0, e não como fim da volta. */
  fromStart: boolean;
}
export interface Fit extends Placing {
  strength: number;
  help: Help;
  /** Qual das leituras vale, com a ajuda inteligente. */
  version: number;
  /** Tom da música ou, na primeira parte, o que o canto sugere. */
  key: Key | null;
  fromFirst: boolean;
}

/** Correções feitas à mão. A chave é o número da nota em `Heard`; o valor é a altura certa, ou null para nota apagada. */
export type Edits = ReadonlyMap<number, string | null>;
/** O que a tela conta sobre uma nota do canto. */
export interface NoteMark {
  /** Número da nota em `Heard`. */
  source: number;
  /** A nota mais próxima do que saiu da boca. */
  sung: string;
  changed: boolean;
  doubtful: boolean;
  /** Notas para trocar, começando pela que o app escolheu. */
  options: string[];
}
/** O canto encaixado no loop. `marks` acompanha as notas de `capture`. */
export interface Fitted {
  capture: Capture;
  marks: readonly NoteMark[];
  /** Batidas no ponto em que a pessoa bateu, antes do ajuste ao tempo. */
  struck: readonly Hit[];
}

const GRID = 0.25;
/** Abaixo desta chance a nota aparece como dúvida. Nas gravações de teste, metade delas estava mesmo errada. */
const DOUBT = 0.6;
const MAX_OPTIONS = 3;

/** Muita gente entra adiantada: isto antes do tempo 0 ainda é o começo do canto. */
const EARLY_SECONDS = 0.15;
/** Uma nota que vem da contagem só vale se dura isto depois dela. */
const MIN_REST_SECONDS = 0.1;

/** Quando o canto começa a valer, em segundos da gravação: o som da contagem fica de fora. */
const singingFrom = ({ bpm, startBeat, fromStart }: Placing): number => (fromStart ? Math.max(0, -beatsToSeconds(startBeat, bpm) - EARLY_SECONDS) : 0);
const afterCount = (notes: readonly DetectedNote[], from: number): DetectedNote[] =>
  notes.map((note) => (note.startSec >= from ? note : { ...note, startSec: from, durationSec: note.startSec + note.durationSec - from }))
    .filter(({ startSec, durationSec }) => startSec > from || durationSec > MIN_REST_SECONDS || from === 0);

/**
 * Quem fala na contagem pode começar a cantar antes de ela acabar. Aí o canto vale na volta seguinte, no mesmo tempo do metrônomo,
 * para nenhuma nota se perder.
 */
export function settle(placing: Placing, talk: Talk | undefined, first: { startSec: number } | undefined): Placing {
  if (!talk || !first || !placing.fromStart) return placing;
  const early = -(placing.startBeat + secondsToBeats(first.startSec, placing.bpm)) - GRID * 2;
  return early <= 0 ? placing : { ...placing, startBeat: placing.startBeat + Math.ceil(early / placing.loopBeats) * placing.loopBeats };
}

/**
 * Procura a melodia no que foi ouvido. Com `join`, a frase repetida a cada volta do loop vira uma só.
 * Com `split`, o que a pessoa falou antes ou depois de cantar não vira nota.
 * Pesado, como `hearBeat`: rodam no Worker, para a música não falhar. Veja listener.ts.
 */
export function hearMelody({ notes: heard, frames, voice, recording }: Listened, given: Placing, key: Key | null, { join = true, split = true }: { join?: boolean; split?: boolean } = {}): Heard {
  const found = split ? findTalk(frames, heard) : undefined, talk = found?.spoken.length ? found : undefined, sung = talk?.sung;
  const all = !talk ? afterCount(heard, singingFrom(given)) : sung ? heard.filter(({ startSec }) => startSec >= sung[0] && startSec < sung[1]) : [];
  const placing = settle(given, talk, all[0]);
  const repeated = findLaps(all, (placing.loopBeats * 60) / placing.bpm), joined = join && repeated !== null;
  const notes = joined ? joinLaps(all, repeated) : all;
  return {
    mode: "melodia", notes, hits: [], readings: understandMelody(notes, { ...placing, ...(key ? { key } : {}) }), curves: notes.map((_, i) => curveOf(frames, all[i]!)),
    laps: 1 + (repeated?.others.length ?? 0), joined, ...(talk ? { talk } : {}), ...(voice ? { clean: recording } : {}),
  };
}
export const hearBeat = (recording: Recording, placing: Placing, profile?: DrumProfile): Heard => ({ mode: "batida", notes: [], hits: detectHits(recording, profile).filter((hit) => hit.startSec >= singingFrom(placing)), readings: [], curves: [], laps: 1, joined: false });

/** Um ponto a cada 30 ms basta para o desenho. */
const CURVE_EVERY = 3;
/** Mais longe que isto da nota, em semitons, é erro do detector ou o caminho para outra nota. */
const CURVE_REACH = 4;

function curveOf(frames: readonly PitchFrame[], { startSec, durationSec, midi }: DetectedNote): [number, number][] {
  const inside = frames.filter(({ timeSec, hz }) => hz !== null && timeSec >= startSec && timeSec <= startSec + durationSec);
  const points: [number, number][] = [];
  for (let i = 0; i < inside.length; i += CURVE_EVERY) {
    // O detector às vezes salta uma oitava; a nota já foi corrigida, e a linha acompanha.
    const away = hzToMidi(inside[i]!.hz!) - midi, folded = away - 12 * Math.round(away / 12);
    if (Math.abs(folded) < CURVE_REACH) points.push([inside[i]!.timeSec - startSec, midi + folded]);
  }
  return points;
}

const sungBeat = (event: { startSec: number }, { bpm, startBeat, fromStart }: Placing): number => {
  const beat = startBeat + secondsToBeats(event.startSec, bpm);
  return fromStart ? Math.max(0, beat) : beat;
};

/** Quem canta por mais de uma volta repete a ideia; vale a primeira volta completa. */
export function firstPass<T>(events: readonly T[], beatOf: (event: T) => number, loopBeats: number): T[] {
  const entry = Math.min(...events.map(beatOf));
  return events.filter((event) => beatOf(event) < entry + loopBeats - GRID / 2);
}

const readingOf = (heard: Heard, { help, version }: Fit): Reading | undefined => (help === "inteligente" ? heard.readings[version] ?? heard.readings[0] : undefined);

/** Quanto do canto ficou de fora por não caber no loop, e o tamanho de loop em que tudo caberia (null se nem o maior serve). */
export function pastLoop(heard: Heard, fit: Fit): { lost: number; bars: (typeof LOOP_BARS)[number] | null } | null {
  const { loopBeats, fromFirst } = fit;
  const beats = readingOf(heard, fit)?.map((note) => note.step * GRID) ?? [...heard.notes, ...heard.hits].map((event) => sungBeat(event, fit));
  const lost = beats.length - firstPass(beats, (beat) => beat, loopBeats).length;
  if (lost === 0) return null;
  const entry = Math.min(...beats), span = Math.max(...beats) - entry + GRID / 2;
  const at = fromFirst ? 0 : ((entry % loopBeats) + loopBeats) % loopBeats;
  const fits = (needed: number) => LOOP_BARS.find((bars) => bars * 4 > needed) ?? null;
  return { lost, bars: fits(at + span) ?? fits(span) };
}

export function fitToLoop(heard: Heard, fit: Fit, edits: Edits = new Map()): Fitted {
  const { loopBeats, strength, fromFirst } = fit;
  const options = {
    bpm: fit.bpm, loopBeats, startBeat: fit.startBeat, ...(fit.fromStart ? { fromStart: true } : {}),
    anchor: fromFirst ? "first-event" as const : "loop" as const, grid: GRID, strength, ...(fit.key && fit.help === "leve" ? { key: fit.key } : {}),
  };
  const ofEvent = (event: { startSec: number }) => sungBeat(event, fit);
  const reading = readingOf(heard, fit);
  // O encaixe só copia o Hz. No lugar dele vai o número da nota, para saber de onde cada uma veio.
  const numbered = heard.notes.map((note, i) => ({ ...note, hz: i + 1 }));
  const notes = reading
    ? readingToLoop(firstPass(reading, (note) => note.step * GRID, loopBeats), numbered, { loopBeats, strength, fromFirst })
    : notesToLoop(firstPass(numbered, ofEvent, loopBeats), options);
  const fitted = notes.map((note) => ({ note, source: note.sungHz! - 1 })).filter(({ source }) => edits.get(source) !== null);
  const hits = firstPass(heard.hits, ofEvent, loopBeats);
  const voice = reading ? readVoice(heard, firstPass(reading, (note) => note.step * GRID, loopBeats), fit) : sungVoice(heard, firstPass(heard.notes.map((note, source) => ({ ...note, source })), ofEvent, loopBeats), fit);
  return {
    capture: {
      notes: fitted.map(({ note, source }) => ({ ...note, pitch: edits.get(source) ?? note.pitch, sungHz: heard.notes[source]!.hz })),
      hits: hitsToLoop(hits, options),
      ...(voice.length > 0 ? { voice } : {}),
      ...(fit.key && fitted.length > 0 ? { key: fit.key } : {}),
    },
    struck: hitsToLoop(hits, { ...options, strength: 0 }),
    marks: fitted.map(({ note, source }) => mark(heard, note.pitch, source, edits.get(source) ?? null, reading)),
  };
}

const wrap = (beat: number, loopBeats: number): number => ((beat % loopBeats) + loopBeats) % loopBeats;

/** Leva as curvas para o loop. `beat` é onde cada nota começa, e `stretch`, quantas batidas dura cada segundo dela. */
function placeCurves(heard: Heard, notes: readonly { source: number; beat: number; stretch: number }[], loopBeats: number): VoiceLine {
  return notes.map(({ source, beat, stretch }) => {
    const inside = wrap(beat, loopBeats);
    // Quem entrou um pouco antes da volta tem a nota no tempo 1, e a linha começa ali com ela.
    const start = inside > loopBeats - GRID / 2 ? inside - loopBeats : inside;
    return (heard.curves[source] ?? [])
      .map(([seconds, midi]): [number, number] => [Math.round((start + seconds * stretch) * 1e3) / 1e3, Math.round(midi * 100) / 100])
      .filter(([at]) => at >= 0 && at <= loopBeats);
  }).filter((piece) => piece.length > 1);
}

/** A voz como ela caiu na música. */
function sungVoice(heard: Heard, notes: readonly (DetectedNote & { source: number })[], fit: Fit): VoiceLine {
  const first = fit.fromFirst && notes[0] ? sungBeat(notes[0], fit) : 0;
  return placeCurves(heard, notes.map((note) => ({ source: note.source, beat: sungBeat(note, fit) - first, stretch: fit.bpm / 60 })), fit.loopBeats);
}

const MAX_STRETCH = 2;
/** A voz no pulso que o app entendeu: quem cantou mais devagar que a música vê cada nota ao lado do que cantou. */
function readVoice(heard: Heard, reading: Reading, { bpm, loopBeats, fromFirst }: Fit): VoiceLine {
  const first = fromFirst ? reading[0]?.step ?? 0 : 0, usual = bpm / 60;
  const at = reading.map(({ source, step, late }) => ({ source, beat: (step - first + late) * GRID, seconds: heard.notes[source]!.startSec }));
  return placeCurves(heard, at.map((note, i) => {
    const next = at[i + 1];
    const pace = next && next.seconds > note.seconds ? (next.beat - note.beat) / (next.seconds - note.seconds) : usual;
    return { ...note, stretch: Math.min(usual * MAX_STRETCH, Math.max(usual / MAX_STRETCH, pace)) };
  }), loopBeats);
}

function mark(heard: Heard, chosen: string, source: number, edited: string | null, reading: Reading | undefined): NoteMark {
  const sung = midiToPitch(Math.round(heard.notes[source]!.midi));
  const read = (reading ?? heard.readings[0])?.find((note) => note.source === source);
  const likely = read ? [read.midi, ...read.others].map(midiToPitch) : [];
  return {
    source, sung, changed: pitchToMidi(edited ?? chosen) !== pitchToMidi(sung),
    doubtful: reading !== undefined && edited === null && (read?.sure ?? 1) < DOUBT,
    options: [...new Set([chosen, sung, ...likely])].slice(0, MAX_OPTIONS),
  };
}

/** Tom que o próprio canto sugere, com o que já foi cantado antes, ou null se há poucas notas diferentes para dizer. */
export const suggestKey = (heard: Heard, placing: Placing, before: readonly Note[] = []): Key | null =>
  guessKey([...before, ...fitToLoop(heard, { ...placing, strength: 1, help: "inteligente", version: 0, key: null, fromFirst: false }).capture.notes]);
