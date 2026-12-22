import type { InstrumentId, Part } from "./song.ts";

/** `label` aparece na lista do instrumento, `name` nas frases, e `hint` ajuda o Helium a escolher. */
interface TimbreInfo { instrument: InstrumentId; label: string; name: string; hint: string }

/** Os sons de cada instrumento. O primeiro de cada um é o padrão. */
export const TIMBRES = {
  grand_piano: { instrument: "piano", label: "de cauda", name: "piano de cauda", hint: "acoustic grand" },
  bright_piano: { instrument: "piano", label: "brilhante", name: "piano brilhante", hint: "bright pop piano" },
  bar_piano: { instrument: "piano", label: "de bar", name: "piano de bar", hint: "detuned saloon upright" },
  electric_grand: { instrument: "piano", label: "elétrico de cauda", name: "piano elétrico de cauda", hint: "80s electric grand" },
  synth_piano: { instrument: "piano", label: "sintetizado", name: "piano sintetizado", hint: "synthetic piano" },

  ep_70s: { instrument: "electric_piano", label: "elétrico anos 70", name: "piano elétrico dos anos 70", hint: "warm Rhodes" },
  ep_80s: { instrument: "electric_piano", label: "elétrico anos 80", name: "piano elétrico dos anos 80", hint: "glassy FM ballad keys" },
  clavinet: { instrument: "electric_piano", label: "clavinete", name: "clavinete", hint: "funky, percussive" },
  harpsichord: { instrument: "electric_piano", label: "cravo", name: "cravo", hint: "baroque harpsichord" },
  celesta: { instrument: "electric_piano", label: "celesta", name: "celesta", hint: "music-box bells" },
  synth_keys: { instrument: "electric_piano", label: "sintetizado", name: "teclado sintetizado", hint: "synthetic keys" },

  jazz_organ: { instrument: "organ", label: "de jazz", name: "órgão de jazz", hint: "drawbar Hammond" },
  rock_organ: { instrument: "organ", label: "de rock", name: "órgão de rock", hint: "overdriven rotary" },
  church_organ: { instrument: "organ", label: "de igreja", name: "órgão de igreja", hint: "pipe organ" },
  accordion: { instrument: "organ", label: "sanfona", name: "sanfona", hint: "accordion, forró" },
  synth_organ: { instrument: "organ", label: "sintetizado", name: "órgão sintetizado", hint: "synthetic organ" },

  nylon_guitar: { instrument: "pluck", label: "violão de nylon", name: "violão de nylon", hint: "soft, bossa nova" },
  steel_guitar: { instrument: "pluck", label: "violão de aço", name: "violão de aço", hint: "bright folk, sertanejo, cavaquinho" },
  clean_guitar: { instrument: "pluck", label: "guitarra limpa", name: "guitarra limpa", hint: "clean electric" },
  muted_guitar: { instrument: "pluck", label: "guitarra abafada", name: "guitarra abafada", hint: "palm-muted, very short" },
  distortion_guitar: { instrument: "pluck", label: "guitarra com distorção", name: "guitarra com distorção", hint: "heavy rock" },
  harp: { instrument: "pluck", label: "harpa", name: "harpa", hint: "orchestral harp" },
  kalimba: { instrument: "pluck", label: "kalimba", name: "kalimba", hint: "thumb piano, short" },
  synth_pluck: { instrument: "pluck", label: "sintetizado", name: "dedilhado sintetizado", hint: "synthetic string" },

  classic_lead: { instrument: "synth_lead", label: "clássico", name: "sintetizador clássico", hint: "analog saw" },
  chip_lead: { instrument: "synth_lead", label: "8 bits", name: "sintetizador 8 bits", hint: "video game" },
  soft_lead: { instrument: "synth_lead", label: "suave", name: "sintetizador suave", hint: "flute-like, round" },
  bright_lead: { instrument: "synth_lead", label: "brilhante", name: "sintetizador brilhante", hint: "wide trance supersaw" },
  metallic_lead: { instrument: "synth_lead", label: "metálico", name: "sintetizador metálico", hint: "FM bell, hard" },

  warm_pad: { instrument: "synth_pad", label: "quente", name: "pad quente", hint: "analog bed" },
  crystal_pad: { instrument: "synth_pad", label: "cristalino", name: "pad cristalino", hint: "glassy, airy" },
  dark_pad: { instrument: "synth_pad", label: "escuro", name: "pad escuro", hint: "deep, cinematic" },
  choir: { instrument: "synth_pad", label: "coro", name: "coro", hint: "human voices, aah" },
  moving_pad: { instrument: "synth_pad", label: "em movimento", name: "pad em movimento", hint: "sweeping filter" },

  orchestra: { instrument: "strings", label: "orquestra", name: "orquestra de cordas", hint: "string section" },
  violin: { instrument: "strings", label: "violino", name: "violino", hint: "solo violin" },
  cello: { instrument: "strings", label: "violoncelo", name: "violoncelo", hint: "solo cello, low" },
  pizzicato: { instrument: "strings", label: "pizzicato", name: "pizzicato", hint: "plucked section, short" },
  tremolo_strings: { instrument: "strings", label: "trêmulo", name: "cordas em trêmulo", hint: "nervous, suspense" },
  synth_strings: { instrument: "strings", label: "sintetizadas", name: "cordas sintetizadas", hint: "80s string machine" },

  classic_bass: { instrument: "bass_synth", label: "clássico", name: "baixo sintetizado clássico", hint: "analog bass" },
  sub_bass: { instrument: "bass_synth", label: "sub grave", name: "sub grave", hint: "808 sub, trap" },
  acid_bass: { instrument: "bass_synth", label: "ácido", name: "baixo ácido", hint: "303 squelch" },
  fat_bass: { instrument: "bass_synth", label: "encorpado", name: "baixo encorpado", hint: "wide, heavy, detuned" },

  finger_bass: { instrument: "bass_electric", label: "com dedos", name: "baixo com dedos", hint: "round, all-purpose" },
  pick_bass: { instrument: "bass_electric", label: "com palheta", name: "baixo com palheta", hint: "sharp attack, rock" },
  slap_bass: { instrument: "bass_electric", label: "slap", name: "baixo com slap", hint: "funk" },
  fretless_bass: { instrument: "bass_electric", label: "sem trastes", name: "baixo sem trastes", hint: "singing, smooth" },
  upright_bass: { instrument: "bass_electric", label: "acústico", name: "baixo acústico", hint: "jazz double bass" },
  synth_electric_bass: { instrument: "bass_electric", label: "sintetizado", name: "baixo elétrico sintetizado", hint: "synthetic string" },

  classic_kit: { instrument: "drum_kit", label: "clássica", name: "bateria clássica", hint: "all-purpose machine" },
  kit_808: { instrument: "drum_kit", label: "808", name: "bateria 808", hint: "long booming kick, trap, Brazilian funk" },
  dance_kit: { instrument: "drum_kit", label: "dançante", name: "bateria dançante", hint: "house, disco, techno" },
  acoustic_kit: { instrument: "drum_kit", label: "acústica", name: "bateria acústica", hint: "natural, soft" },
  lofi_kit: { instrument: "drum_kit", label: "lo-fi", name: "bateria lo-fi", hint: "dusty, muffled hip hop" },
  rock_kit: { instrument: "drum_kit", label: "rock", name: "bateria de rock", hint: "big, roomy, loud" },
} as const satisfies Record<string, TimbreInfo>;

export type TimbreId = keyof typeof TIMBRES;
export const TIMBRE_IDS = Object.keys(TIMBRES) as TimbreId[];

export const timbresOf = (instrument: InstrumentId): TimbreId[] => TIMBRE_IDS.filter((id) => TIMBRES[id].instrument === instrument);
export const defaultTimbre = (instrument: InstrumentId): TimbreId => timbresOf(instrument)[0]!;

/** O timbre que a parte toca. Músicas antigas não têm um, e o de outro instrumento não vale. */
export const timbreOf = ({ instrument, timbre }: Pick<Part, "instrument" | "timbre">): TimbreId =>
  timbre && TIMBRES[timbre].instrument === instrument ? timbre : defaultTimbre(instrument);
