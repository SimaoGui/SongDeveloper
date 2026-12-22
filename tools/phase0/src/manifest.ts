import type { DrumId, ToolName } from "@songdev/core";

/** Uma chamada esperada. args é comparado parcialmente. */
export interface ExpectedCall { tool: ToolName; args?: Record<string, unknown> }

/** Roteiro da Fase 0. A página de gravação mostra; o avaliador compara. Este arquivo roda no navegador. */
export type Sample =
  | { id: string; kind: "melodia"; title: string; bpm: number; notes: { pitch: string; startBeat: number; beats: number }[] }
  | { id: string; kind: "batida"; title: string; syllables: string; bpm: number; hits: { drum: DrumId; startBeat: number }[] }
  | { id: string; kind: "calibracao"; title: string; drum: DrumId; syllable: string; repetitions: number }
  | {
      id: string; kind: "pedido"; phrase: string;
      /** Música em que o pedido é feito. */
      fixture: "vazia" | "tres_partes";
      /** O que a pessoa teria acabado de cantar. */
      capture?: "melodia" | "batida";
      /** Qualquer uma das alternativas vale. Uma lista exige todas as chamadas dela, em qualquer ordem. */
      accept: (ExpectedCall | ExpectedCall[])[];
    };

type SampleOf<K extends Sample["kind"]> = Extract<Sample, { kind: K }>;
type Accept = SampleOf<"pedido">["accept"][number];

/** As chamadas de uma alternativa, seja ela uma chamada só ou uma lista. */
export const callsOf = (alternative: Accept): ExpectedCall[] => (Array.isArray(alternative) ? alternative : [alternative]);

const REST = "–";

/** "A3:1 –:0.5 C4:0.5 | E4:2": altura e duração em batidas, uma depois da outra. As barras separam compassos. */
function melody(id: string, title: string, bpm: number, line: string): SampleOf<"melodia"> {
  const notes: SampleOf<"melodia">["notes"] = [];
  let startBeat = 0;
  for (const token of line.split(/\s+/).filter((t) => t !== "|")) {
    const [pitch = "", length = "1"] = token.split(":");
    const beats = Number(length);
    if (pitch !== REST) notes.push({ pitch, startBeat, beats });
    startBeat += beats;
  }
  return { id, kind: "melodia", title, bpm, notes };
}

const MOUTH: Record<string, DrumId> = { tum: "kick", "pá": "snare", ts: "hihat_closed", tsss: "hihat_open" };

/** Cada sílaba ocupa um passo da grade; "–" é silêncio. A mesma linha aparece na tela e gera as batidas esperadas. */
function beat(id: string, title: string, bpm: number, step: number, syllables: string): SampleOf<"batida"> {
  const hits: SampleOf<"batida">["hits"] = [];
  syllables.split(/\s+/).filter((t) => t !== "|").forEach((syllable, i) => {
    const drum = MOUTH[syllable];
    if (drum) hits.push({ drum, startBeat: i * step });
  });
  return { id, kind: "batida", title, syllables, bpm, hits };
}

const calibration = (id: string, title: string, drum: DrumId, syllable: string): SampleOf<"calibracao"> =>
  ({ id, kind: "calibracao", title, drum, syllable, repetitions: 5 });

const MELODIES = [
  melody("melodia-01", "Degraus, subindo e descendo", 80, "C4:1 D4:1 E4:1 F4:1 | E4:1 D4:1 C4:2"),
  melody("melodia-02", "Escada em lá menor", 84, "A3:1 B3:1 C4:2 | D4:1 C4:1 B3:2 | C4:1 D4:1 E4:2 | D4:1 B3:1 A3:2"),
  melody("melodia-03", "Saltos pequenos", 88, "C4:1 E4:1 D4:1 F4:1 | E4:1 G4:1 E4:2 | D4:1 F4:1 E4:1 C4:1 | D4:1 B3:1 C4:2"),
  melody("melodia-04", "Notas repetidas (cante “tá, tá, tá”)", 92, "E4:1 E4:1 E4:1 D4:1 | D4:1 D4:1 C4:2 | B3:1 B3:1 C4:1 D4:1 | C4:1 B3:1 A3:2"),
  melody("melodia-05", "Arpejo", 92, "A3:1 C4:1 E4:1 A4:1 | G4:1 E4:1 D4:1 B3:1 | C4:1 E4:1 A4:1 E4:1 | D4:1 B3:1 A3:2"),
  melody("melodia-06", "Saltos grandes", 84, "C4:1 G4:1 E4:2 | D4:1 A4:1 F4:2 | E4:1 C5:1 G4:2 | F4:1 D4:1 C4:2"),
  melody("melodia-07", "Com pausas no meio", 96, "D4:1 –:1 F4:1 –:1 | A4:1 G4:1 F4:1 –:1 | E4:1 –:1 G4:1 –:1 | F4:1 E4:1 D4:2"),
  melody("melodia-08", "Fora do tempo forte", 100, "E4:0.5 G4:1 A4:0.5 G4:2 | E4:0.5 D4:1 E4:0.5 C4:2 | D4:0.5 E4:1 G4:0.5 A4:2 | G4:0.5 E4:1 D4:0.5 C4:2"),
  melody("melodia-09", "Notas curtas", 104, "A3:0.5 B3:0.5 C4:0.5 D4:0.5 E4:1 C4:1 | D4:0.5 E4:0.5 F4:0.5 D4:0.5 E4:2 | E4:0.5 D4:0.5 C4:0.5 B3:0.5 C4:1 A3:1 | B3:0.5 C4:0.5 D4:0.5 B3:0.5 A3:2"),
  melody("melodia-10", "Tudo junto, mais rápido", 116, "A3:0.5 E4:1 D4:0.5 C4:0.5 D4:0.5 E4:1 | G4:0.5 G4:0.5 E4:1 –:1 C4:1 | D4:0.5 F4:1 A4:0.5 G4:0.5 F4:0.5 E4:1 | C4:0.5 D4:0.5 B3:1 A3:2"),
];

const BEATS = [
  beat("batida-01", "Bumbo e caixa", 80, 1, "tum pá tum pá | tum pá tum pá"),
  beat("batida-02", "Entra o chimbal", 84, 0.5, "tum ts pá ts tum ts pá ts | tum ts pá ts tum ts pá ts"),
  beat("batida-03", "Bumbo dobrado", 88, 0.5, "tum – pá – tum tum pá – | tum – pá – tum tum pá –"),
  beat("batida-04", "Chimbal seguido", 90, 0.5, "tum ts ts ts pá ts ts ts | tum ts ts ts pá ts ts ts"),
  beat("batida-05", "Chimbal aberto no fim", 92, 0.5, "tum ts pá ts tum ts pá tsss | tum ts pá ts tum ts pá tsss"),
  beat("batida-06", "Caixa fora do lugar", 96, 0.5, "tum ts ts pá – ts tum ts | tum ts ts pá – ts pá –"),
  beat("batida-07", "Disco", 110, 0.5, "tum tsss pá tsss tum tsss pá tsss | tum tsss pá tsss tum tsss pá tsss"),
  beat("batida-08", "Bumbo adiantado", 100, 0.5, "tum ts pá tum – tum pá ts | tum ts pá tum ts tum pá –"),
  beat("batida-09", "Chimbal dobrado", 80, 0.25, "tum – ts ts pá – ts – tum – ts ts pá – ts – | tum – ts ts pá – ts – tum – ts ts pá – ts –"),
  beat("batida-10", "Levada completa", 80, 0.25, "tum – ts – pá – ts tum – tum ts – pá – tsss – | tum – ts ts pá – ts tum – tum ts – pá – tum pá"),
];

const CALIBRATION = [
  calibration("calibracao-kick", "Bumbo", "kick", "tum"),
  calibration("calibracao-snare", "Caixa", "snare", "pá"),
  calibration("calibracao-hihat-closed", "Chimbal fechado, bem curto", "hihat_closed", "ts"),
  calibration("calibracao-hihat-open", "Chimbal aberto, comprido", "hihat_open", "tsss"),
];

type RequestOptions = Pick<SampleOf<"pedido">, "fixture" | "capture">;
const EMPTY: RequestOptions = { fixture: "vazia" };
const EMPTY_SUNG: RequestOptions = { fixture: "vazia", capture: "melodia" };
const EMPTY_BEAT: RequestOptions = { fixture: "vazia", capture: "batida" };
const SONG: RequestOptions = { fixture: "tres_partes" };
const SONG_SUNG: RequestOptions = { fixture: "tres_partes", capture: "melodia" };
const SONG_BEAT: RequestOptions = { fixture: "tres_partes", capture: "batida" };

/*
 * Cada chamada esperada é um comando completo e válido. Na comparação:
 * - só contam os campos escritos aqui; o que a resposta trouxer a mais não atrapalha;
 * - name, question, notes e hits são livres: servem só para o comando ser válido;
 * - "campo~": [min, max] aceita qualquer número da faixa no lugar do valor exato.
 */
const add = (instrument: string, events_from: "captured" | "written", rest: Record<string, unknown> = {}): ExpectedCall =>
  ({ tool: "add_part", args: { name: "parte nova", instrument, events_from, ...rest } });
const mix = (part_id: string, change: Record<string, unknown>): ExpectedCall => ({ tool: "mix_part", args: { part_id, ...change } });
const edit = (part_id: string, operation: string, rest: Record<string, unknown> = {}): ExpectedCall =>
  ({ tool: "edit_notes", args: { part_id, operation, ...rest } });

const ANY_NOTES = { notes: [{ pitch: "A2", startBeat: 0, beats: 4 }] };
const ANY_HITS = { hits: [{ drum: "kick", startBeat: 0 }, { drum: "snare", startBeat: 1 }] };
const ARPEGGIOS = ["arpeggio_up", "arpeggio_down", "arpeggio_updown"];
/** Um volume um pouco menor pode vir como mudança ou como valor final. As partes começam em -6 dB. */
const QUIETER_DRUMS = [
  mix("bateria", { volume_change_db: -3, "volume_change_db~": [-12, -1] }),
  mix("bateria", { volume_db: -9, "volume_db~": [-18, -7] }),
];

const REQUESTS: [phrase: string, options: RequestOptions, ...accept: Accept[]][] = [
  // Andamento, tom e tamanho do loop
  ["Sobe o andamento pra cento e vinte e tira o teclado.", SONG, [{ tool: "set_song", args: { bpm: 120 } }, mix("teclado-base", { muted: true })]],
  ["Acelera um pouquinho, tá muito arrastado.", SONG, { tool: "set_song", args: { bpm: 118, "bpm~": [112, 135] } }],
  ["Deixa em noventa BPM e muda o tom pra dó maior.", SONG, { tool: "set_song", args: { bpm: 90, key: { tonic: "C", mode: "major" } } }],
  ["Quero um loop de oito compassos.", EMPTY, { tool: "set_song", args: { loop_bars: 8 } }],

  // Tocar, parar, desfazer
  ["Toca aí pra eu ouvir.", SONG, { tool: "transport", args: { action: "play" } }, { tool: "transport", args: { action: "restart" } }],
  ["Para um pouquinho.", SONG, { tool: "transport", args: { action: "pause" } }],
  ["Volta pro começo.", SONG, { tool: "transport", args: { action: "restart" } }],
  ["Desfaz isso.", SONG, { tool: "history", args: { action: "undo" } }],
  ["Ficou pior, volta como tava.", SONG, { tool: "history", args: { action: "undo" } }],
  ["Não, não, refaz o que eu acabei de desfazer.", SONG, { tool: "history", args: { action: "redo" } }],

  // Partes novas com o que a pessoa cantou
  ["Quero um teclado base tocando assim.", EMPTY_SUNG, add("electric_piano", "captured")],
  [
    "Faz um dedilhado com essas notas.", EMPTY_SUNG,
    add("pluck", "captured"),
    ...["pluck", "electric_piano", "piano"].flatMap((instrument) => ARPEGGIOS.map((pattern) => add(instrument, "captured", { pattern }))),
  ],
  // Os dois compassos da captura são iguais: repetir um ou dois dá no mesmo.
  ["A bateria vai ser assim, ó, repetindo até o fim.", EMPTY_BEAT, add("drum_kit", "captured", { repeat_bars: 2 }), add("drum_kit", "captured", { repeat_bars: 1 })],
  ["Põe umas cordas fazendo isso aqui e abaixa um pouco a bateria.", SONG_SUNG, ...QUIETER_DRUMS.map((quieter) => [add("strings", "captured"), quieter])],
  ["Um baixo bem gordo, desse jeito.", EMPTY_SUNG, add("bass_synth", "captured"), add("bass_electric", "captured")],
  ["Pega o que eu cantei e transforma num arpejo de teclado.", EMPTY_SUNG, ...ARPEGGIOS.map((pattern) => add("electric_piano", "captured", { pattern }))],

  // Partes novas escritas pelo Helium
  ["Coloca um pad suave acompanhando o teclado.", SONG, add("synth_pad", "written", ANY_NOTES)],
  ["Monta uma bateria de disco pra mim.", EMPTY, add("drum_kit", "written", ANY_HITS)],
  ["Cria uma linha de baixo simples em lá menor.", EMPTY, add("bass_electric", "written", ANY_NOTES), add("bass_synth", "written", ANY_NOTES)],
  ["Inventa uma melodia de piano que combine com o resto.", SONG, add("piano", "written", ANY_NOTES)],

  // Refazer uma parte que já existe
  ["Troca a batida da bateria por essa aqui.", SONG_BEAT, { tool: "replace_part_events", args: { part_id: "bateria", events_from: "captured" } }],
  ["Refaz o baixo assim.", SONG_SUNG, { tool: "replace_part_events", args: { part_id: "baixo", events_from: "captured" } }],

  // Corrigir notas
  [
    "Aquela notinha do final do teclado, sobe ela um pouco.", SONG,
    edit("teclado-base", "shift_note", { note_index: -1, semitones: 2, "semitones~": [1, 12] }),
    edit("teclado-base", "shift_note", { note_index: 15, semitones: 2, "semitones~": [1, 12] }),
  ],
  [
    "Bota som de piano no teclado e sobe ele uma oitava.", SONG,
    [{ tool: "set_instrument", args: { part_id: "teclado-base", instrument: "piano" } }, edit("teclado-base", "transpose", { semitones: 12 })],
  ],
  ["Transforma o teclado num arpejo subindo.", SONG, edit("teclado-base", "arpeggiate", { pattern: "arpeggio_up" })],
  ["O teclado saiu meio torto, ajusta no tempo.", SONG, edit("teclado-base", "quantize"), edit("teclado-base", "quantize", { strength: 1, "strength~": [0.5, 1] })],
  ["Deixa as notas do baixo mais curtinhas.", SONG, edit("baixo", "stretch", { factor: 0.5, "factor~": [0.1, 0.9] })],
  ["O baixo só ficou bom nos dois primeiros compassos, repete eles no loop inteiro.", SONG, edit("baixo", "repeat", { repeat_bars: 2 })],
  ["Apaga a primeira nota do baixo.", SONG, edit("baixo", "delete_note", { note_index: 0 })],

  // Trocar o som
  ["Troca o teclado por um órgão.", SONG, { tool: "set_instrument", args: { part_id: "teclado-base", instrument: "organ" } }],
  ["Quero esse baixo com som de sintetizador.", SONG, { tool: "set_instrument", args: { part_id: "baixo", instrument: "bass_synth" } }],

  // Mixagem
  ["Dá uma abaixada na bateria.", SONG, ...QUIETER_DRUMS],
  ["Deixa o teclado mais escuro.", SONG, mix("teclado-base", { darkness: 0.6, "darkness~": [0.3, 1] })],
  ["Tira a bateria.", SONG, mix("bateria", { muted: true })],
  // Solo nos dois, teclado mudo ou as duas coisas: o que se ouve é igual.
  [
    "Deixa só o baixo e a bateria.", SONG,
    [mix("baixo", { solo: true }), mix("bateria", { solo: true })],
    mix("teclado-base", { muted: true }),
    [mix("baixo", { solo: true }), mix("bateria", { solo: true }), mix("teclado-base", { muted: true })],
  ],
  ["Põe um eco no teclado.", SONG, mix("teclado-base", { echo: 0.35, "echo~": [0.1, 1] })],
  ["Apaga o baixo de vez, não quero mais ele.", SONG, { tool: "remove_part", args: { part_id: "baixo" } }],

  // Falta informação: perguntar em vez de adivinhar
  ["Quero um teclado fazendo assim, ó.", EMPTY, { tool: "ask_user", args: { question: "Como é o teclado? Cante para mim.", needs_capture: "melody" } }],
  ["Bateria desse jeito aqui.", EMPTY, { tool: "ask_user", args: { question: "Como é a batida? Faça com a boca.", needs_capture: "beat" } }],
  ["Muda aquela nota lá.", SONG, { tool: "ask_user", args: { question: "Qual nota, e de qual instrumento?" } }],
];

export const SAMPLES: Sample[] = [
  ...CALIBRATION,
  ...MELODIES,
  ...BEATS,
  ...REQUESTS.map(([phrase, options, ...accept], i): Sample => ({ id: `pedido-${String(i + 1).padStart(2, "0")}`, kind: "pedido", phrase, ...options, accept })),
];
