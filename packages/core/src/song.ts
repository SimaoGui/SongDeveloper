import { z } from "zod";
import { pitchToMidi, TONICS } from "./music.ts";
import { TIMBRE_IDS } from "./timbres.ts";

export const INSTRUMENTS = [
  "piano", "electric_piano", "organ", "pluck", "strings", "voices", "flute", "saxophone", "brass", "woodwinds", "synth_lead", "synth_pad",
  "bass_synth", "bass_electric", "drum_kit",
] as const;
export type InstrumentId = (typeof INSTRUMENTS)[number];

export const INSTRUMENT_LABELS: Record<InstrumentId, string> = {
  piano: "piano", electric_piano: "teclado", organ: "órgão", pluck: "dedilhado", synth_lead: "sintetizador solo",
  strings: "cordas", voices: "coral", flute: "flauta", saxophone: "saxofone", brass: "metais", woodwinds: "madeiras", synth_pad: "pad",
  bass_synth: "baixo sintetizado", bass_electric: "baixo elétrico", drum_kit: "bateria",
};

export const DRUMS = ["kick", "snare", "hihat_closed", "hihat_open", "clap", "tom"] as const;
export type DrumId = (typeof DRUMS)[number];

export const BPM_RANGE = { min: 50, max: 220 } as const;
export const LOOP_BARS = [1, 2, 4, 8] as const;
export const BEATS_PER_BAR = 4;
export const MAX_PARTS = 16;
export const MAX_EVENTS_PER_PART = 512;
export const MAX_SECTIONS = 16;
export const MAX_SECTION_BARS = 64;
/** O tamanho da música inteira. Passa de seis minutos a 110 BPM, e o WAV ainda cabe na memória do navegador. */
export const MAX_SONG_BARS = 176;

const Pitch = z.string().refine((p) => pitchToMidi(p) !== null, "altura inválida; use o formato A3, C#4 ou Eb2").describe("Scientific pitch name, e.g. A3, C#4, Eb2.");
const Velocity = z.number().min(0.05).max(1);

/** Tempos em batidas (semínimas) a partir do início do loop. */
export const NoteSchema = z.object({
  pitch: Pitch,
  startBeat: z.number().min(0),
  beats: z.number().positive(),
  velocity: Velocity.default(0.8),
  /** Frequência realmente cantada, quando a nota veio da voz. */
  sungHz: z.number().positive().optional(),
});
export type Note = z.infer<typeof NoteSchema>;

export const HitSchema = z.object({ drum: z.enum(DRUMS), startBeat: z.number().min(0), velocity: Velocity.default(0.9) });
export type Hit = z.infer<typeof HitSchema>;

/** O caminho da voz no loop: trechos contínuos de pares [batida, altura em semitons MIDI]. Serve só para mostrar na tela. */
export const VoiceSchema = z.array(z.array(z.tuple([z.number().min(0), z.number().min(0).max(127)])).max(4000)).max(MAX_EVENTS_PER_PART);
export type VoiceLine = z.infer<typeof VoiceSchema>;

export const KeySchema = z.object({ tonic: z.enum(TONICS), mode: z.enum(["major", "minor"]) });

export const PartSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(60),
  instrument: z.enum(INSTRUMENTS),
  /** Qual som do instrumento. Quem lê usa timbreOf: um timbre que não existe mais não pode impedir a música de abrir. */
  timbre: z.enum(TIMBRE_IDS).optional().catch(undefined),
  source: z.enum(["canto", "boca", "escrita"]),
  volumeDb: z.number().min(-40).max(6),
  muted: z.boolean(),
  solo: z.boolean(),
  /** 0 = aberto e brilhante, 1 = bem fechado e escuro. */
  darkness: z.number().min(0).max(1),
  reverb: z.number().min(0).max(1),
  echo: z.number().min(0).max(1),
  notes: z.array(NoteSchema).max(MAX_EVENTS_PER_PART),
  hits: z.array(HitSchema).max(MAX_EVENTS_PER_PART),
  /** A parte é uma frase deste tamanho, em compassos, repetida. Mudar uma nota muda todas as repetições. */
  repeatBars: z.union([z.literal(1), z.literal(2), z.literal(4)]).optional(),
  /** Como a pessoa cantou, antes de qualquer ajuste. */
  voice: VoiceSchema.optional(),
});
export type Part = z.infer<typeof PartSchema>;

/** Um trecho da música: introdução, verso, refrão. As partes tocam o loop de sempre, e aqui se diz quem fica calado. */
export const SectionSchema = z.object({
  id: z.string().min(1),
  /** Pode repetir: uma música tem mais de um refrão. */
  name: z.string().min(1).max(40),
  /** Quanto dura. O loop recomeça até completar os compassos, e pode parar no meio. */
  bars: z.number().int().min(1).max(MAX_SECTION_BARS),
  /** Partes que não tocam aqui. Assim uma parte nova entra na música inteira. */
  silent: z.array(z.string()).max(MAX_PARTS),
});
export type Section = z.infer<typeof SectionSchema>;

export const SongSchema = z.object({
  schema: z.literal(1),
  bpm: z.number().min(BPM_RANGE.min).max(BPM_RANGE.max),
  key: KeySchema,
  /** Verdadeiro depois que a pessoa escolheu o tom, ou que o primeiro canto o definiu. */
  keySet: z.boolean().optional(),
  /** Verdadeiro quando foi o canto que definiu o tom. Ele vale enquanto houver alguma parte com notas. */
  keySung: z.boolean().optional(),
  loopBars: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8)]),
  parts: z.array(PartSchema).max(MAX_PARTS),
  /** Na ordem em que tocam. Sem elas, a música é um loop só. */
  sections: z.array(SectionSchema).min(1).max(MAX_SECTIONS).optional(),
});
export type Song = z.infer<typeof SongSchema>;

export const emptySong = (): Song => ({ schema: 1, bpm: 110, key: { tonic: "A", mode: "minor" }, loopBars: 4, parts: [] });
export const loopBeats = (song: Song): number => song.loopBars * BEATS_PER_BAR;

/** Uma parte soa se não estiver muda e, havendo solo em alguma, se ela também estiver em solo. */
export function isAudible(part: Part, song: Song): boolean {
  if (part.muted) return false;
  return song.parts.some((p) => p.solo) ? part.solo : true;
}
