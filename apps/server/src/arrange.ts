import {
  BEATS_PER_BAR, isInKey, midiToPitch, pitchToMidi, type DrumId, type Hit, type InstrumentId, type Key, type Note, type Pattern, type Song,
} from "@songdev/core";

/** Partes prontas do modo sem chave, no tom da música e do tamanho do loop. */
export interface Arrangement { notes?: Omit<Note, "sungHz">[]; hits?: Hit[]; pattern?: Pattern; step_beats?: number }

/** Graus dos acordes, um por compasso: i VI III VII no menor e I V vi IV no maior. */
const PROGRESSION = { minor: [0, 5, 2, 6], major: [0, 4, 5, 3] } as const;
/** Acorde diminuto: soa tenso demais para uma base. */
const DIMINISHED = { minor: 1, major: 6 } as const;

/** Instrumentos de uma nota por vez, que fazem a melodia. */
const SOLOISTS: readonly InstrumentId[] = ["synth_lead", "flute", "saxophone", "brass", "woodwinds"];

const note = (midi: number, startBeat: number, beats: number, velocity: number) => ({ pitch: midiToPitch(midi), startBeat, beats, velocity });
const pitchClass = (midi: number): number => midi % 12;

function scaleOf(key: Key) {
  const notes = Array.from({ length: 128 }, (_, midi) => midi).filter((midi) => isInKey(midi, key));
  const tonic = notes.findIndex((midi) => midiToPitch(midi).replace(/-?\d+$/, "") === key.tonic);
  return {
    /** Nota do grau pedido, a primeira a partir de `low`; `steps` anda pela escala. */
    at(degree: number, low: number, steps = 0): number {
      const index = notes.findIndex((midi, i) => midi >= low && (i - tonic + 70) % 7 === degree % 7);
      return notes[index + steps]!;
    },
  };
}

/** Escolhe o acorde de cada compasso pelo que já toca nele; sem notas, usa a progressão padrão. */
export function chordDegrees(song: Song): number[] {
  const scale = scaleOf(song.key);
  const defaults = PROGRESSION[song.key.mode];
  const playing = song.parts.filter((p) => !p.muted).flatMap((p) => p.notes);
  return Array.from({ length: song.loopBars }, (_, bar) => {
    const usual = defaults[bar % 4]!;
    const weights = new Map<number, number>();
    for (const n of playing) {
      const overlap = Math.min(n.startBeat + n.beats, (bar + 1) * BEATS_PER_BAR) - Math.max(n.startBeat, bar * BEATS_PER_BAR);
      if (overlap <= 0) continue;
      const pc = pitchClass(pitchToMidi(n.pitch)!);
      weights.set(pc, (weights.get(pc) ?? 0) + overlap);
    }
    if (weights.size === 0) return usual;
    const score = (degree: number) =>
      [0, 2, 4].reduce((sum, step) => sum + (weights.get(pitchClass(scale.at(degree, 48, step))) ?? 0), degree === usual ? 0.01 : 0);
    const candidates = [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== DIMINISHED[song.key.mode]);
    return candidates.reduce((best, d) => (score(d) > score(best) ? d : best));
  });
}

export function arrange(instrument: InstrumentId, song: Song, request: string): Arrangement {
  if (instrument === "drum_kit") return { hits: drums(song.loopBars, request) };
  const scale = scaleOf(song.key);
  const bars = chordDegrees(song).map((degree, bar) => ({ degree, from: bar * BEATS_PER_BAR }));
  const wantsChords = /\b(acordes?|bloco)\b/.test(request);
  const wantsArpeggio = /\b(arpej|dedilh)/.test(request);

  if (instrument === "bass_electric" || instrument === "bass_synth" || /\btuba\b/.test(request)) {
    const disco = /\b(disco|house|dance|eletronic)/.test(request);
    return {
      notes: bars.flatMap(({ degree, from }) => {
        const root = scale.at(degree, 28);
        if (disco) return Array.from({ length: 8 }, (_, i) => note(root + (i % 2) * 12, from + i / 2, 0.4, i % 2 ? 0.7 : 0.9));
        return [note(root, from, 0.75, 0.95), note(root, from + 1.5, 0.5, 0.75), note(scale.at(degree, 28, 4), from + 2, 0.75, 0.85), note(root, from + 3, 0.5, 0.8), note(root + 12, from + 3.5, 0.5, 0.7)];
      }),
    };
  }
  // As três notas ficam sempre na mesma oitava, então a mão quase não se mexe entre os acordes.
  const chord = (degree: number, low: number) => [0, 2, 4].map((steps) => low + ((scale.at(degree, 48, steps) - low) % 12 + 12) % 12).sort((a, b) => a - b);
  if (instrument === "brass" && /\b(metais|naipe|sopros|trompetes|trombones|trompas)\b/.test(request)) {
    // O naipe responde em golpes curtos, fora do tempo forte.
    return { notes: bars.flatMap(({ degree, from }) => [[0, 0.5, 0.8], [1.5, 0.5, 0.9], [3.5, 0.5, 0.85]].flatMap(([at, beats, velocity]) => chord(degree, 55).map((m) => note(m, from + at!, beats!, velocity!)))) };
  }
  if (SOLOISTS.includes(instrument) || /\b(melodia|solo) (de|com|no) /.test(request)) {
    const low = /\b(trombone|trompa|fagote|baritono|tenor)\b/.test(request) ? 48 : 60;
    return {
      notes: bars.flatMap(({ degree, from }, bar) => {
        const phrase = bar % 2 === 0 ? [[4, 0, 1], [2, 1, 0.5], [3, 1.5, 0.5], [4, 2, 1.5]] : [[2, 0, 1.5], [1, 1.5, 0.5], [0, 2, 1.5]];
        return phrase.map(([steps, at, beats]) => note(scale.at(degree, low, steps), from + at!, beats!, at === 0 ? 0.85 : 0.7));
      }),
    };
  }

  const arpeggio = wantsArpeggio || (!wantsChords && (instrument === "electric_piano" || instrument === "pluck"));
  if (arpeggio) {
    return {
      notes: bars.flatMap(({ degree, from }) => [0, 2, 4, 7].map((steps) => note(scale.at(degree, 48, steps), from, BEATS_PER_BAR, 0.75))),
      pattern: "arpeggio_updown",
      step_beats: /\brapid/.test(request) ? 0.25 : 0.5,
    };
  }
  const low = instrument === "strings" || /\bfeminin/.test(request) ? 60 : 52;
  // "Acordes oitavados": cada nota soa também uma oitava acima.
  const block = (degree: number) => chord(degree, low).flatMap((m) => (/\boitavad[oa]s?\b/.test(request) ? [m, m + 12] : [m]));
  if (instrument === "piano" || instrument === "electric_piano") {
    return { notes: bars.flatMap(({ degree, from }) => [[0, 1.5, 0.85], [1.5, 1, 0.65], [2.5, 1.5, 0.75]].flatMap(([at, beats, velocity]) => block(degree).map((m) => note(m, from + at!, beats!, velocity!)))) };
  }
  return { notes: bars.flatMap(({ degree, from }) => block(degree).map((m) => note(m, from, BEATS_PER_BAR, 0.65))), pattern: "block_chords" };
}

function drums(loopBars: number, request: string): Hit[] {
  const style = /\b(disco|house|dance|eletronic)/.test(request) ? "disco" : /\b(lent|calm|balada|devagar|suave)/.test(request) ? "slow" : "pop";
  const wantsFill = loopBars > 1 || /\bvirad/.test(request);
  const hits: Hit[] = [];
  for (let bar = 0; bar < loopBars; bar++) {
    const fill = wantsFill && bar === loopBars - 1;
    const add = (drum: DrumId, beats: number[], velocity: number) => {
      for (const beat of beats) if (!fill || beat < 3) hits.push({ drum, startBeat: bar * BEATS_PER_BAR + beat, velocity });
    };
    if (style === "disco") {
      add("kick", [0, 1, 2, 3], 0.95);
      add("clap", [1, 3], 0.8);
      add("hihat_open", [0.5, 1.5, 2.5, 3.5], 0.55);
    } else if (style === "slow") {
      add("kick", bar % 2 === 0 ? [0] : [0, 1.5], 0.9);
      add("snare", [2], 0.8);
      add("hihat_closed", [0, 1, 2, 3], 0.5);
    } else {
      add("kick", bar % 2 === 0 ? [0, 2] : [0, 1.5, 2], 0.95);
      add("snare", [1, 3], 0.85);
      add("hihat_closed", [0, 1, 2, 3], 0.65);
      add("hihat_closed", [0.5, 1.5, 2.5, 3.5], 0.4);
    }
    if (fill) {
      const at = bar * BEATS_PER_BAR + 3;
      hits.push({ drum: "snare", startBeat: at, velocity: 0.8 }, { drum: "snare", startBeat: at + 0.25, velocity: 0.6 }, { drum: "tom", startBeat: at + 0.5, velocity: 0.85 }, { drum: "tom", startBeat: at + 0.75, velocity: 0.95 });
    }
  }
  return hits.sort((a, b) => a.startBeat - b.startBeat);
}
