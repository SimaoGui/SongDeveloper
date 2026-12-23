import type { TimbreId } from "@songdev/core";

/**
 * De onde vêm as gravações. As pastas ficam lado a lado, na pasta passada ao comando; `coral` é a que coral.py escreve.
 * Só entra aqui o que pode ser redistribuído num projeto aberto: CC0 ou CC BY. Os créditos estão em CREDITOS.txt.
 */
export const REPOS = {
  fluid: { folder: "midi-js-soundfonts", url: "https://github.com/gleitz/midi-js-soundfonts" },
  vsco: { folder: "VSCO-2-CE", url: "https://github.com/sgossner/VSCO-2-CE" },
  vcsl: { folder: "VCSL", url: "https://github.com/sgossner/VCSL" },
  sax: { folder: "MTG.SoloSax", url: "https://github.com/sfzinstruments/MTG.SoloSax" },
  rhodes: { folder: "jlearman.jRhodes3c", url: "https://github.com/sfzinstruments/jlearman.jRhodes3c" },
  keys: { folder: "GregSullivan.E-Pianos", url: "https://github.com/sfzinstruments/GregSullivan.E-Pianos" },
  cello: { folder: "karoryfer-bigcat.cello", url: "https://github.com/sfzinstruments/karoryfer-bigcat.cello" },
  archtop: { folder: "karoryfer.shinyguitar", url: "https://github.com/sfzinstruments/karoryfer.shinyguitar" },
  gretsch: { folder: "karoryfer.black-and-green-guitars", url: "https://github.com/sfzinstruments/karoryfer.black-and-green-guitars" },
  jazzbass: { folder: "karoryfer.growlybass", url: "https://github.com/sfzinstruments/karoryfer.growlybass" },
  upright: { folder: "dsmolken.double-bass", url: "https://github.com/sfzinstruments/dsmolken.double-bass" },
  jazzdrums: { folder: "virtuosity_drums", url: "https://github.com/sfzinstruments/virtuosity_drums" },
  bigdrums: { folder: "karoryfer.big-rusty-drums", url: "https://github.com/sfzinstruments/karoryfer.big-rusty-drums" },
  coral: { folder: "coral", url: "https://huggingface.co/datasets/DynamicSuperb/VocalSet" },
} as const;
export type Repo = keyof typeof REPOS;

export interface Layer {
  repo: Repo;
  dir: string;
  /** Escolhe os arquivos. O primeiro grupo é a nota, como "A#3", ou o número dela. */
  name: RegExp;
  /** Semitons do nome até a nota que soa: muitas coleções contam as oitavas uma abaixo. */
  up?: number;
  /** Semitons por número, quando o nome traz um número. */
  every?: number;
  /** Região que a camada cobre, quando não é a do timbre inteiro. */
  from?: number;
  to?: number;
  /** Só para camadas somadas: volume em dB, lugar no estéreo de -1 a 1, desafinação em centésimos e atraso em segundos. */
  gain?: number;
  pan?: number;
  detune?: number;
  late?: number;
}

export interface Source {
  /** Região em que o instrumento é tocado de verdade, em notas MIDI. */
  from: number;
  to: number;
  /** O som se mantém enquanto a nota dura. */
  held?: boolean;
  /** Quanto fica de cada nota, em segundos. */
  seconds: number;
  stereo?: boolean;
  /** Som que decai e é cortado antes de morrer: um trecho dele se repete, cada vez mais baixo. */
  loop?: boolean;
  /** As camadas soam juntas, numa grade de três semitons. Sem isto, cada camada cuida da sua região. */
  together?: boolean;
  /** Os MP3 da coleção entram como vieram. */
  asIs?: boolean;
  /** Já veio com cada voz na nota certa. */
  tuned?: boolean;
  layers: Layer[];
}
export const STEP = 3;

/** Notas do FluidR3, de três em três semitons, em arquivos de três segundos. */
const fluid = (file: string, from: number, to: number, held = false): Source =>
  ({ from, to, held, seconds: 3.2, loop: true, asIs: true, layers: [{ repo: "fluid", dir: `FluidR3_GM/${file}-mp3`, name: /^([A-G]b?\d)\.mp3$/, from, to }] });

const VSCO = { winds: "Woodwinds", brass: "Brass", strings: "Strings" } as const;
const vsco = (family: keyof typeof VSCO, folder: string, name: RegExp, more: Partial<Layer> = {}): Layer => ({ repo: "vsco", dir: `${VSCO[family]}/${folder}`, name, up: 12, ...more });
const EDGE = "Aerophones/Edge-blown Aerophones";
const vcsl = (dir: string, name: RegExp, more: Partial<Layer> = {}): Layer => ({ repo: "vcsl", dir, name, up: 12, ...more });

/** Sopro ou arco sozinho: um microfone, cinco segundos, com repetição. */
const solo = (from: number, to: number, ...layers: Layer[]): Source => ({ from, to, held: true, seconds: 5, layers });
/** Som que decai sozinho, com o tempo que precisa para isso. */
const ringing = (from: number, to: number, seconds: number, stereo: boolean, ...layers: Layer[]): Source => ({ from, to, seconds, stereo, layers });
/** Naipe: várias camadas somadas. */
const section = (from: number, to: number, seconds: number, held: boolean, ...layers: Layer[]): Source => ({ from, to, held, seconds, stereo: true, together: true, layers });

const sax = (voice: string, first: number, from: number, to: number): Source =>
  solo(from, to, { repo: "sax", dir: "MTG Solo Saxophones/Samples", name: new RegExp(`^${voice}_(\\d+)\\.flac$`), up: first - 1 });
const choir = (name: string, from: number, to: number): Source =>
  ({ from, to, held: true, seconds: 5.2, stereo: true, tuned: true, layers: [{ repo: "coral", dir: name, name: /^(\d+)\.wav$/ }] });

/** As gravações usadas. O piano brilhante e o coro do pad são os mesmos sons, mudados na hora de tocar. */
export const SOURCES: Partial<Record<TimbreId, Source>> = {
  grand_piano: ringing(33, 93, 6.5, true, { repo: "vcsl", dir: "Chordophones/Zithers/Grand Piano, Steinway B/Sus", name: /_([A-G]#?-?\d)_vl3_rr1\.wav$/ }),
  upright_piano: ringing(33, 93, 5.5, true, vcsl("Chordophones/Zithers/Upright Piano, Knight/Sustains", /_vl2_rr1_([A-G]#?-?\d)\.wav$/)),
  electric_grand: ringing(27, 96, 5, false, { repo: "keys", dir: "CP80/Samples", name: /^(\d+)-[A-G]#?\d-(?:F|FF|MP)\.flac$/ }),

  ep_70s: { from: 29, to: 90, seconds: 3.4, stereo: true, loop: true, layers: [{ repo: "rhodes", dir: "jRhodes3c-looped-flac-sfz", name: /^As_(\d+)__.*_(?:2[789]\d|210\d)-stereo\.flac$/ }] },
  wurlitzer: ringing(33, 92, 4, false, { repo: "keys", dir: "Wurlitzer EP200/Samples", name: /^((?:[a-g]b?\d)(?=f\.)|e4(?=ff\.)|gb4(?=mp\.))/ }),
  ep_80s: fluid("electric_piano_2", 36, 90),
  clavinet: fluid("clavinet", 36, 84),
  harpsichord: ringing(33, 86, 4.5, true, vcsl("Chordophones/Zithers/Harpsichord, French/Sustains", /_([A-G]#?\d)_rr1_Main\.wav$/)),
  celesta: fluid("celesta", 48, 96),

  jazz_organ: fluid("drawbar_organ", 36, 90, true),
  rock_organ: fluid("rock_organ", 36, 90, true),
  church_organ: { from: 36, to: 96, held: true, seconds: 3.8, stereo: true, layers: [vcsl(`${EDGE}/Pipe Organ/Loud`, /_([A-G]#?\d)\.wav$/)] },
  accordion: fluid("accordion", 42, 87, true),

  nylon_guitar: fluid("acoustic_guitar_nylon", 40, 85),
  steel_guitar: fluid("acoustic_guitar_steel", 40, 85),
  clean_guitar: ringing(40, 86, 4.5, false, { repo: "gretsch", dir: "Samples/green/ord", name: /^twang_([a-g]b?\d)_mf_rr1\.wav$/, up: -12 }),
  jazz_guitar: section(40, 85, 5, false,
    { repo: "archtop", dir: "Samples/electric", name: /^([a-g]b?\d)_vl3_rr1_2\.wav$/, pan: -0.12 },
    { repo: "archtop", dir: "Samples/acoustic", name: /^([a-g]b?\d)_vl3_rr1_1\.wav$/, gain: -5, pan: 0.35 }),
  muted_guitar: fluid("electric_guitar_muted", 40, 82),
  distortion_guitar: fluid("distortion_guitar", 40, 85, true),
  harp: ringing(28, 98, 5, true, { repo: "vsco", dir: "Strings/Harp", name: /_([A-G]\d)_m?[fp]\.wav$/ }),
  kalimba: fluid("kalimba", 48, 93),

  orchestra: section(36, 93, 5, true,
    vsco("strings", "Cello Section/susvib", /_([A-G]#?\d)_v3_1\.wav$/, { to: 66, gain: 0, pan: 0.35 }),
    vsco("strings", "Viola Section/susvib", /_([A-G]#?\d)_v2_1\.wav$/, { from: 48, to: 81, gain: -1, pan: 0.1 }),
    vsco("strings", "Violin Section/susVib", /_([A-G]#?\d)_v2\.wav$/, { from: 55, gain: 0, pan: -0.35 })),
  violin: solo(55, 96, { repo: "vsco", dir: "Strings/Solo Violin/Arco Vib", name: /_([A-G]\d)_f\.wav$/ }),
  cello: solo(36, 81, { repo: "cello", dir: "Samples/sus", name: /^([A-G]b?\d)_mf_d\.wav$/, up: 12 }),
  pizzicato: section(36, 87, 2.2, false,
    vsco("strings", "Cello Section/pizzT", /_([A-G]#?\d)_v2_RR1\.wav$/, { to: 66, pan: 0.35 }),
    vsco("strings", "Violin Section/Pizz", /_([A-G]#?\d)_v2_rr1\.wav$/, { from: 55, pan: -0.35 }),
    vsco("strings", "Violin Section/Pizz", /_([A-G]#?\d)_v2_rr2\.wav$/, { from: 55, pan: 0.05, gain: -4, late: 0.008 })),
  tremolo_strings: section(36, 87, 4.6, true,
    vsco("strings", "Cello Section/trem", /_([A-G]#?\d)_v2_1\.wav$/, { to: 66, pan: 0.35 }),
    vsco("strings", "Viola Section/trem", /_([A-G]#?\d)_v2_rr1\.wav$/, { from: 48, to: 81, gain: -1, pan: 0.1 }),
    vsco("strings", "Violin Section/Trem", /_([A-G]#?\d)_v2\.wav$/, { from: 55, pan: -0.35 })),

  finger_bass: ringing(25, 63, 4.5, false, { repo: "jazzbass", dir: "sustain", name: /^([a-g]b?\d)_f_rr1\.wav$/, up: -12 }),
  pick_bass: fluid("electric_bass_pick", 28, 61),
  slap_bass: fluid("slap_bass_1", 28, 61),
  fretless_bass: fluid("fretless_bass", 28, 61),
  upright_bass: ringing(24, 57, 3.5, false, { repo: "upright", dir: "pizz", name: /^pizz_([a-g]b?\d)_ma\.wav$/ }),

  mixed_choir: choir("mixed_choir", 46, 79),
  women_choir: choir("women_choir", 58, 79),
  men_choir: choir("men_choir", 46, 67),
  uh_choir: choir("uh_choir", 46, 79),
  gospel_choir: choir("gospel_choir", 46, 79),

  alto_sax: sax("alt_f", 49, 49, 81),
  tenor_sax: sax("ten_f", 44, 44, 76),
  soft_tenor_sax: solo(46, 86, vcsl("Aerophones/Reed Aerophones/Tenor Saxophone/Vibrato", /_([A-G]#?\d)_var\d\.wav$/)),
  soprano_sax: sax("sop_f", 56, 56, 88),
  baritone_sax: sax("bar_f", 36, 36, 69),

  concert_flute: solo(60, 96, vsco("winds", "Flute/susvib", /_([A-G]\d)_v1_1\.wav$/)),
  plain_flute: solo(60, 96, vsco("winds", "Flute/susNV", /_([A-G]\d)_v1_1\.wav$/)),
  recorder: solo(60, 96,
    vcsl(`${EDGE}/Baroque Tenor Recorder/SusVib`, /_([A-G]#?\d)_rr1_Main\.wav$/, { to: 64 }),
    vcsl(`${EDGE}/Baroque Alto Recorder/SusVib`, /_([A-G]#?\d)_rr1_Main\.wav$/, { from: 67, to: 86 }),
    vcsl(`${EDGE}/Baroque Soprano Recorder/Sustain`, /_([A-G]#?\d)_rr1_Main\.wav$/, { from: 90 })),
  pan_flute: fluid("pan_flute", 60, 96, true),
  ocarina: solo(69, 84, vcsl(`${EDGE}/Ocarina, Typical/Sustains/SusVib`, /_([A-G]#?\d)\.wav$/)),
  piccolo: solo(79, 103, vsco("winds", "Piccolo/Sus", /_([A-G]\d)_sustain1\.wav$/)),

  trumpet: solo(53, 84, vsco("brass", "Trumpet/susvib", /_([A-G]#?\d)_v2_rr1\.wav$/)),
  muted_trumpet: solo(58, 81, vsco("brass", "Trumpet/harmonM-sus", /_([A-G]#?\d)_v3_rr1\.wav$/)),
  // As duas camadas se completam: a coleção não tem todas as notas em cada jeito de tocar.
  trombone: solo(34, 65, vsco("brass", "Tenor Trombone/sus", /_([A-G]#?\d)_v2_1\.wav$/), vsco("brass", "Tenor Trombone/vib", /_([A-G]#?\d)_v1_1\.wav$/, { from: 55, to: 57 })),
  french_horn: fluid("french_horn", 36, 78, true),
  tuba: solo(34, 62, vsco("brass", "Tuba/sus", /_([A-G]#?\d)_v2_rr1_Mid\.wav$/), vsco("brass", "Tuba/sus", /_([A-G]#?\d)_v1_rr1_Mid\.wav$/, { from: 62 })),
  brass_section: section(34, 82, 4.6, true,
    vsco("brass", "Tenor Trombone/sus", /_([A-G]#?\d)_v3_1\.wav$/, { to: 65, pan: 0.4 }),
    vsco("brass", "Tenor Trombone/vib", /_([A-G]#?\d)_v1_1\.wav$/, { from: 41, to: 65, pan: 0.15, gain: -3, detune: 6, late: 0.012 }),
    vsco("brass", "F Horn/sus", /_([A-G]#?\d)_v3_1\.wav$/, { to: 67, pan: -0.15, gain: -4 }),
    vsco("brass", "Trumpet/sus", /_([A-G]#?\d)_v3_rr1\.wav$/, { from: 55, pan: -0.4 }),
    vsco("brass", "Trumpet/susvib", /_([A-G]#?\d)_v2_rr1\.wav$/, { from: 55, pan: -0.1, gain: -2, detune: -6, late: 0.014 })),

  // O arquivo chamado F#5 soa um semitom abaixo do nome.
  clarinet: solo(50, 89, vsco("winds", "Clarinet/susLong", /_([A-G]#?\d)_v2_rr1_sum\.wav$/, { to: 86 }), vsco("winds", "Clarinet/susLong", /_(F#5)_v2_rr1_sum\.wav$/, { from: 89, up: 11 })),
  oboe: solo(58, 89, vsco("winds", "Oboe/Vib", /_([A-G]#?\d)_v1_Main\.wav$/)),
  bassoon: solo(34, 72, vsco("winds", "Bassoon/sus", /_([A-G]#?\d)_v2_1\.wav$/, { to: 42 }), vsco("winds", "Bassoon/vib", /_([A-G]#?\d)_v2_1\.wav$/, { from: 45 })),
  english_horn: fluid("english_horn", 52, 82, true),
  harmonica: solo(48, 96, vcsl("Aerophones/Free Aerophones/Harmonica-Hohner-Super64/Sustains/Vib", /_([A-G]\d)\.wav$/)),
};
