import {
  applyCommand, BPM_RANGE, isFeminine, isInKey, isSongCommand, keyLabel, listOf, LOOP_BARS, loopBeats, parseCommand, phraseBars, pitchToMidi, sectionLabel, suggestSections, timbreOf, TIMBRES, timbresOf, TONICS, USUAL_SECTIONS,
  type InstrumentId, type Key, type Mode, type Part, type Pattern, type Song, type TimbreId,
} from "@songdev/core";
import { arrange } from "./arrange.ts";
import type { Brain, BrainDecision, BrainInput, ToolCall } from "./brain.ts";
import { partIdFor, plain } from "./ids.ts";
import { firstSections, joinSections, namedSections, sectionsIn, withoutSections, type SpokenSection } from "./spoken-sections.ts";

const NEEDS_KEY = "Para eu entender a sua voz, falta colocar a chave do Gemini em GEMINI_API_KEY, no arquivo .env.";
const HELP = "Sem a chave do Gemini eu só entendo pedidos simples, como “coloca uma bateria”, “abaixa o baixo” ou “desfaz”.";
const HELP_NOT = "Sem a chave do Gemini eu me confundo com pedidos que dizem “não”. Diga só o que fazer, como “tira o baixo” ou “aumenta a bateria”.";

/** Atende pedidos simples por escrito, sem IA, para experimentar o app sem chave. */
export class OfflineBrain implements Brain {
  readonly kind = "offline";
  readonly model = null;

  async decide(input: BrainInput): Promise<BrainDecision> {
    // As regras dão sempre a mesma resposta; tentar de novo não ajuda.
    if (input.retry) return { calls: [] };
    if (!input.text) return { calls: [], text: NEEDS_KEY };
    return new Reader(input).read(input.text);
  }
}

const NUMBERS: Record<string, number> = {
  dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13,
  catorze: 14, quatorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30,
  quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90, cem: 100, cento: 100, duzentos: 200,
};
const words = (from: number, to: number) => Object.keys(NUMBERS).filter((w) => NUMBERS[w]! >= from && NUMBERS[w]! <= to).join("|");
const SMALL = `(?:${words(2, 9)})`;
const BELOW_100 = `(?:(?:${words(20, 90)})(?: e ${SMALL})?|${words(10, 19)}|${SMALL})`;
const NUMBER_WORDS = new RegExp(`\\b(?:(?:${words(100, 200)})(?: e ${BELOW_100})?|${BELOW_100})\\b`, "g");

/** "cento e vinte" vira "120", antes de o "e" separar os pedidos. */
export const digits = (text: string): string =>
  text.replace(NUMBER_WORDS, (found) => String(found.split(" e ").reduce((sum, word) => sum + NUMBERS[word]!, 0)));

const INSTRUMENT_WORDS: { instrument: InstrumentId; name: string; pattern: RegExp }[] = [
  // Em "bateria 808" o número fala da bateria; sozinho, é o baixo.
  { instrument: "bass_synth", name: "baixo sintetizado", pattern: /\bbaixo (?:sintetizado|synth|eletronico)\b|(?<!\b(?:bateria|batida|beat|percussao)(?: \w+)? )\b808\b(?! [nd]a bateria)|\bsub\b/ },
  { instrument: "piano", name: "piano", pattern: /\bpiano eletrico de cauda\b/ },
  { instrument: "electric_piano", name: "teclado", pattern: /\bpiano eletrico\b|\bteclad\w+\b|\brhodes\b|\bwurlitzer\b|\bclavinete?\b|\bcravo\b|\bcelesta\b/ },
  { instrument: "piano", name: "piano", pattern: /\bpiano\b/ },
  { instrument: "organ", name: "órgão", pattern: /\borgao\b|\bsanfona\b|\bacordeao\b/ },
  { instrument: "synth_pad", name: "pad", pattern: /\bpad\b|\bcama\b|\bcolchao\b|\batmosfera\b/ },
  { instrument: "voices", name: "coral", pattern: /\bcor(?:al|o|ais|os)\b|\bvozes\b|\bbacking vocals?\b/ },
  { instrument: "saxophone", name: "saxofone", pattern: /\bsax(?:ofones?|es)?\b/ },
  { instrument: "flute", name: "flauta", pattern: /\bflautas?\b|\bflautim\b|\bpiccolo\b|\bpifano\b|\bocarina\b/ },
  { instrument: "brass", name: "metais", pattern: /\btrompetes?\b|\btrombones?\b|\btrompas?\b|\btuba\b|\bmetais\b|\bnaipe\b(?! de cordas)|\bsopros\b/ },
  { instrument: "woodwinds", name: "clarinete", pattern: /\bclarinetes?\b|\bclarineta\b|\boboe\b|\bfagote\b|\bcorne ingles\b|\bgaita\b|\bmadeiras\b/ },
  { instrument: "strings", name: "cordas", pattern: /\bcordas\b|\bviolinos?\b|\bvioloncelos?\b|\bcello\b|\bpizzicatos?\b|\borquestra\b/ },
  { instrument: "synth_lead", name: "sintetizador", pattern: /\bsintetizador\b|\bsynth\b|\blead\b|\b8 ?bits?\b|\bmelodia\b(?! d[eo] )/ },
  { instrument: "drum_kit", name: "bateria", pattern: /\bbateria\b|\bbatida\b|\bbeat\b|\bpercussao\b|\blevada\b(?! de)|\bbumbo\b/ },
  { instrument: "bass_electric", name: "baixo", pattern: /\b(?:contra)?baixo\b/ },
  { instrument: "pluck", name: "dedilhado", pattern: /\bviolao\b|\bviola\b|\bguitarra\b|\bcavaquinho\b|\bharpa\b|\bkalimba\b/ },
];
/** Nome com acento quando a pessoa usou outra palavra para o mesmo som. */
const SPOKEN_NAMES: Record<string, string> = {
  violao: "violão", viola: "viola", guitarra: "guitarra", cavaquinho: "cavaquinho", harpa: "harpa", kalimba: "kalimba", sanfona: "sanfona", acordeao: "acordeão",
  flauta: "flauta", melodia: "melodia", violino: "violino", violinos: "violinos", violoncelo: "violoncelo", cello: "violoncelo", contrabaixo: "contrabaixo",
  clavinet: "clavinete", clavinete: "clavinete", cravo: "cravo", celesta: "celesta", coro: "coro", coral: "coral", vozes: "vozes",
  saxofone: "saxofone", sax: "saxofone", flautas: "flautas", flautim: "flautim", piccolo: "flautim", pifano: "pífano", ocarina: "ocarina",
  trompete: "trompete", trompetes: "trompetes", trombone: "trombone", trombones: "trombones", trompa: "trompa", trompas: "trompas", tuba: "tuba", metais: "metais", sopros: "sopros",
  clarinete: "clarinete", clarineta: "clarinete", oboe: "oboé", fagote: "fagote", "corne ingles": "corne inglês", gaita: "gaita", madeiras: "madeiras",
};

/** Palavras que dizem o timbre quando já se sabe o instrumento. Vale a primeira que aparecer, de cima para baixo. */
const TIMBRE_WORDS: Partial<Record<TimbreId, RegExp>> = {
  electric_grand: /\beletrico de cauda\b/, grand_piano: /\bde cauda\b|\bacustico\b/, upright_piano: /\bde armario\b|\bvertical\b/, bright_piano: /\bbrilhante\b/,
  bar_piano: /\bde (?:bar|boteco|saloon)\b|\bhonky\b|\bdesafinado\b/, synth_piano: /\bsintetizado\b|\beletronico\b/,
  ep_70s: /\banos 70\b|\brhodes\b/, wurlitzer: /\banos 60\b|\bwurlitzer\b/, ep_80s: /\banos 80\b/, clavinet: /\bclavinete?\b/, harpsichord: /\bcravo\b/, celesta: /\bcelesta\b/, synth_keys: /\bsintetizado\b|\beletronico\b/,
  jazz_organ: /\bjazz\b|\bhammond\b/, rock_organ: /\brock\b/, church_organ: /\bigreja\b|\bcatedral\b|\btubos\b/, accordion: /\bsanfona\b|\bacordeao\b/, synth_organ: /\bsintetizado\b|\beletronico\b/,
  jazz_guitar: /\bguitarra(?: \w+)? de jazz\b|\bsemi ?acustica\b/, steel_guitar: /\bde aco\b|\bfolk\b|\bcavaquinho\b|\bviola\b/, distortion_guitar: /\bdistor\w+\b|\brock\b|\bpesada\b/, muted_guitar: /\babafad\w+\b/,
  nylon_guitar: /\bnylon\b|\bviolao\b/, clean_guitar: /\bguitarra\b|\blimpa\b/, harp: /\bharpa\b/, kalimba: /\bkalimba\b/, synth_pluck: /\bsintetizado\b/,
  chip_lead: /\b8 ?bits?\b|\bvideo ?game\b/, soft_lead: /\bsuave\b/, bright_lead: /\bbrilhante\b/, metallic_lead: /\bmetalic[oa]\b/, classic_lead: /\bclassic[oa]\b/,
  crystal_pad: /\bcristal\w*\b/, dark_pad: /\bescur[oa]\b/, moving_pad: /\bmovimento\b/, warm_pad: /\bquente\b/,
  pizzicato: /\bpizzicatos?\b/, tremolo_strings: /\btremolo\b/, cello: /\bvioloncelos?\b|\bcello\b/, violin: /\bviolinos?\b/, synth_strings: /\bsintetizadas\b/, orchestra: /\borquestra\b/,
  women_choir: /\bfeminin[oa]s?\b|\bmulher(?:es)?\b|\bangelica[ls]?\b|\bangelical\b|\bde anjos\b/, men_choir: /\bmasculin[oa]s?\b|\bhomens\b/, uh_choir: /\bu+h+\b|\bsuaves?\b|\bbacking\b|\bde fundo\b/, gospel_choir: /\bgospel\b|\bigreja\b|\bcoral forte\b/, mixed_choir: /\bmisto\b/,
  // "Sax mais alto" fala do volume.
  soft_tenor_sax: /\btenor suave\b|\bsuave\b|\bjazz\b|\bbossa\b/, tenor_sax: /\btenor\b/, soprano_sax: /\bsoprano\b/, baritone_sax: /\bbaritono\b/, alto_sax: /\bsax(?:ofone)? alto\b/,
  recorder: /\bdoces?\b/, pan_flute: /\bde pa\b|\bandina\b/, plain_flute: /\bsem vibrato\b/, ocarina: /\bocarina\b/, piccolo: /\bflautim\b|\bpiccolo\b|\bpifano\b/, concert_flute: /\btransvers\w+\b/,
  muted_trumpet: /\bsurdina\b/, trumpet: /\btrompetes?\b/, trombone: /\btrombones?\b/, french_horn: /\btrompas?\b/, tuba: /\btuba\b/, brass_section: /\bnaipe\b|\bmetais\b|\bsopros\b/,
  clarinet: /\bclarinet\w+\b/, oboe: /\boboe\b/, bassoon: /\bfagote\b/, english_horn: /\bcorne ingles\b/, harmonica: /\bgaita\b/,
  acid_bass: /\bacid[oa]\b/, sub_bass: /\bsub\b|\b808\b/, fat_bass: /\bencorpado\b|\bgordo\b/, classic_bass: /\bclassico\b/,
  finger_bass: /\bdedos?\b/, pick_bass: /\bpalheta\b/, slap_bass: /\bslap\b/, fretless_bass: /\bsem trastes?\b/, upright_bass: /\bacustico\b|\bjazz\b/,
  kit_808: /\b808\b|\btrap\b/, dance_kit: /\bdancante\b|\beletronica\b|\bhouse\b/, acoustic_kit: /\bacustica\b/, lofi_kit: /\blo-?fi\b/, rock_kit: /\brock\b/, classic_kit: /\bclassica\b/,
};
interface SpokenTimbre { instrument: InstrumentId; timbre: TimbreId; words: string }
/** Baixo elétrico e sintetizado são "o baixo" para quem pede; nos outros, o instrumento citado já decide. */
function timbreIn(text: string, instrument: InstrumentId): SpokenTimbre | undefined {
  const around = FAMILIES[0]!.includes(instrument) ? [instrument, ...FAMILIES[0]!] : [instrument];
  for (const near of around) {
    for (const [timbre, pattern] of Object.entries(TIMBRE_WORDS) as [TimbreId, RegExp][]) {
      const words = TIMBRES[timbre].instrument === near ? pattern.exec(text)?.[0] : undefined;
      if (words) return { instrument: near, timbre, words };
    }
  }
  return undefined;
}

const FAMILIES: InstrumentId[][] = [["bass_electric", "bass_synth"], ["electric_piano", "piano", "organ"], ["synth_lead", "synth_pad"]];
const familyOf = (instrument: InstrumentId): InstrumentId[] => FAMILIES.find((f) => f.includes(instrument)) ?? [instrument];
const notFound = (name: string): string => `Não achei ${name} na música.`;

interface Mention { instrument: InstrumentId; name: string; index: number; /** Como a pessoa escreveu. */ words?: string }
function instrumentsIn(text: string): Mention[] {
  const found: Mention[] = [];
  let rest = text;
  for (const { instrument, name, pattern } of INSTRUMENT_WORDS) {
    const match = pattern.exec(rest);
    if (!match) continue;
    found.push({ instrument, name: SPOKEN_NAMES[match[0]] ?? name, index: match.index, words: match[0] });
    // Apaga o trecho lido para "piano elétrico" não contar também como piano.
    rest = rest.slice(0, match.index) + " ".repeat(match[0].length) + rest.slice(match.index + match[0].length);
  }
  return found.sort((a, b) => a.index - b.index);
}

const PITCH_CLASSES: Record<string, number> = { do: 0, re: 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11 };
const NOTE = "(do|re|mi|fa|sol|la|si)(?: (sustenido|bemol)|(#))?";
const KEY_WITH_MODE = new RegExp(`\\b${NOTE} (maior|menor)\\b`);
const KEY_AFTER_TOM = new RegExp(`\\btom\\b(?: da musica)? (?:para|pra|de|em) ${NOTE}$`);

function keyIn(text: string, mode: Mode): Key | null {
  const m = KEY_WITH_MODE.exec(text) ?? KEY_AFTER_TOM.exec(text);
  if (!m) return null;
  const shift = m[2] === "bemol" ? -1 : m[2] === "sustenido" || m[3] ? 1 : 0;
  return { tonic: TONICS[(PITCH_CLASSES[m[1]!]! + shift + 12) % 12]!, mode: m[4] === "maior" ? "major" : m[4] === "menor" ? "minor" : mode };
}

const ORDINALS = ["primeira", "segunda", "terceira", "quarta", "quinta", "sexta", "setima", "oitava"];
const NOTE_REF = new RegExp(`\\b(?:(ultima|${ORDINALS.join("|")}) not(?:a|inha)|not(?:a|inha) (\\d+)|not(?:a|inha) (?:do|no) (final|fim))\\b`);

/** "outro timbre no baixo", "muda o som do teclado": sem dizer qual, vai para o próximo. */
const OTHER_TIMBRE = /\b(?:outro|proximo|troca\w*|troque|muda\w*|mude|varia\w*|varie) (?:(?:o|de|esse|outro) )*(?:timbre|som)\b/;
/** Fala de como a parte deve soar, e não só dela: "gostei do baixo ácido" não pede nada. */
const SHAPE = /\b(deix\w+|fi[cq]\w+|usa\w*|use|mais|som de)\b/;
const ALL = /\b(tudo|todos|todas|todo mundo|musica|geral)\b/;
const SHOWN = /\b(assim|(desse|deste) jeito|(dessa|desta) forma|cantei|cantar|mostrar|essas notas|ess[ae] aqui|isso aqui|tan tan|tum ta|la la)\b/;
const CHANGE = /\b(troca\w*|troque|muda\w*|mude|substitu\w+|transforma\w*|vira)\b/;
const MUTE = /\b(tira\w*|tire|silencia\w*|silencie|muta\w*|cala|desliga\w*|corta)\b|^(?:(?:deixa|fica|toca) )?sem\b/;
const REMOVE = /\b(apaga\w*|apague|delet\w+|exclu\w+|remov\w+|joga fora)\b/;
const UNMUTE = /\b(volta|voltar|traz|liga|religa|devolve|desmuta)\b/;
const UP = /\b(aument\w+|sobe|subir|suba|levanta|mais alt[oa]|mais forte|mais volume)\b/;
const DOWN = /\b(abaix[ae]\w*|baix[ae]|diminu\w+|reduz\w*|quieto|baixinh[oa]|mais frac[oa]|mais suave|menos volume)\b/;
const DARKER = /\b(escur\w+|abafad\w+|fechad\w+|quente|quentinh\w+)\b/;
const BRIGHTER = /\b(clar[oa]|brilhante|brilho|abert[oa])\b/;
const REVERB = /\b(reverb\w*|ambiencia)\b/;
const ECHO = /\b(eco|delay)\b/;
const ADD = /\b(quero|queria|gostaria|preciso|coloca\w*|coloque|bota\w*|poe|ponha|adiciona\w*|adicione|acrescent\w+|cria\w*|crie|faz\w*|faca|inclu\w+|entra|manda|comeca|toca|monta|escreve|compoe|mete|joga|agora)\b/;
/** Um artigo indefinido antes do instrumento mostra que é parte nova: "um baixo", "uma linha de baixo". */
const NEW = /\b(?:um|uma|outro|outra|num|numa) (?:(?:arpejo|acorde|solo|ritmo|levada|linha|base|melodia|riff|som) (?:de|com|no) )?(?:\w+ )?$/;

const NEGATION = /\b(nao|nunca|jamais|nem)\b/;
/** "não quero mais o baixo". O que vem depois precisa ser só o nome de uma parte ou de um efeito. */
const UNWANTED = /^(?:(?:eu|agora|ja|tambem) )*nao (?:quero|queria|preciso)(?: mais)? (.+)$/;
/** "tudo menos a bateria", "todos exceto o baixo". */
const EXCEPT = /^(.*) (?:menos|exceto|fora|salvo) (.+)$/;
/** "Quero ouvir tudo menos a bateria" não diz o que mudar: quem fica de fora é que se cala. */
const KEEP = /^(?:(?:eu|agora|so|quero|deixa|toca|tocar|ouvir|escutar|mantem) )*(?:tudo|todos|todas|todo mundo)$/;
const FILLER = /\b([oa]s?|uma?|ess[ae]s?|est[ae]s?|aquel[ae]s?|nenhuma?|de|d[oa]s?|em|n[oa]s?|mais|ouvir|escutar|som|linha|parte|musica|loop|aqui|agora)\b/g;

/** "Volta a ser um loop só", "desfaz a divisão": outro jeito de tirar as seções. */
const ONE_LOOP = /\bloop so\b|\bso um loop\b|\b(?:desfaz|tira|remove|apaga)\w* (?:a |essa |esta )?divisao\b/;
/** Fala da estrutura da música, com ou sem os nomes das seções. */
const STRUCTURE = /\b(divid\w+|divisao|estrutur\w+|secao|secoes|arranjo da musica)\b/;
const EVERYONE = /\b(tudo|todos|todas|todo mundo)\b/;
const ONLY = /\b(so|somente|apenas)\b/;
/** Uma parte que sai: "a bateria sai no refrão", "a bateria não toca na introdução". */
const LEAVES = /\b(sai|saem|some|somem|param|cala|calam)\b|\bpara(?= (?:de|n[oa]s?) |$)|\bnao (toc\w+|entr\w+|aparec\w+|quer\w+|tem)\b|\bsem\b/;
const BETWEEN = /\b(?:antes|depois) d|\bentre\b/;
const COPY = /\b(?:repet|duplic|copi)\w+/;
const RENAME = /\b(?:renome\w+|chama\w*|chame|nome)\b/;
const SWAP = /\bde lugar\b|\bordem\b|\binvert\w+/;
/** Fora o nome da seção, só há "entra", "toca" ou "ela": quem toca foi dito antes. */
const ONLY_VERBS = /^(?:(?:e|mas|ele|ela|eles|elas|entr\w+|toc\w+|aparec\w+)\b ?)*$/;
const GO = /\b(toca\w*|vai|va|vamos|pula|salta|ouvir|escutar|solta|comeca\w*|play|volta)\b/;
/** "Uma ponte", "mais um refrão", "uma nova seção de solo": o artigo vem logo antes do nome. */
const NEW_SECTION = /\b(?:uma?|outr[oa]|nov[oa])(?: (?:nov[oa]|outr[oa]))?(?: (?:secao|trecho|parte)(?: de)?)? $/;
const IN_IT = /\b(?:n[oa]s?|d[oa]s?|ness[ae]|nest[ae]) $/;
/** Fala das notas, e não de onde a parte toca. */
const ABOUT_NOTES = /\bnot(?:a|inha)s?\b|\bvirad\w+|\bdiferent\w+/;
/** Diz onde uma parte toca. Sem um destes verbos, o pedido é sobre as notas ou o som dela. */
const PLACES = /\b(?:entr|toc|aparec|comec|deix|fi[cq]|usa|mant|lev|pass|mov|guard|reserv|volt)\w*\b/;
/** "Não toca" e "não quero" dizem o que fazer; "não apaga" diz o que não fazer. */
const NOT_THERE = /\bnao (?:toc|entr|aparec|quer|tem)\w*/;
const MIX_IN_SECTION = "As notas, o som e o volume de cada parte valem para a música inteira. Em cada seção, dá para escolher quem toca.";
const KEY_IN_SECTION = "O tom vale para a música inteira. Para mudar, diga só o tom, como “muda para dó maior”.";
const NO_SECTIONS = "A música ainda não tem seções. Peça, por exemplo, “divide em introdução, verso e refrão”.";

/** "um pouco", sem quantidade, "muito". */
const amount = (text: string, little: number, normal: number, much: number): number =>
  /\b(pouco|pouquinho|tiquinho|leve\w*|tico)\b/.test(text) ? little : /\b(muito|bem|bastante|demais)\b/.test(text) ? much : normal;
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const round = (value: number): number => Math.round(value * 100) / 100;

type Target = Pick<Part, "id" | "name" | "instrument"> & Partial<Part>;
type Action = (target: Target) => ToolCall[];
/** null: não entendi. Texto: entendi, mas não dá para fazer. */
type Reading = ToolCall[] | string | null;

const arpeggioIn = (text: string): Pattern => (/\bsub(indo|ida)\b/.test(text) ? "arpeggio_up" : /\bdesc(endo|ida)\b/.test(text) ? "arpeggio_down" : "arpeggio_updown");

/** Lê um pedido, dividido em trechos ("abaixa o baixo" e "tira a bateria"). */
class Reader {
  #input: BrainInput;
  #song: Song;
  #parts: Target[];
  #text = "";
  /** Última parte citada, para "e coloca eco" valer para ela. */
  #last: Target | undefined;
  /** Última ação, para "abaixa o baixo e a bateria". */
  #again: Action | undefined;
  /** Partes criadas neste pedido: "com arpejo" já entrou na hora de escrever as notas. */
  #added = new Set<Target>();
  /** Nota citada em um trecho sem ação: "a última nota do piano, desce ela". */
  #note: number | undefined;
  /** Quem fica de fora em "tira tudo menos a bateria". */
  #spared = new Set<Target>();

  constructor(input: BrainInput) {
    this.#input = input;
    this.#song = input.song;
    this.#parts = [...input.song.parts];
  }

  read(request: string): BrainDecision {
    // "é" viraria "e" sem o acento e separaria "a batida é assim" em dois pedidos.
    this.#text = digits(plain(request.replace(/(^|\s)é(?=\s|$)/gi, " ")).replace(/["“”'!?:…]/g, " ").replace(/\s+/g, " ").trim())
      .replace(/\b(por favor|por gentileza|entao|ai|ne)\b/g, " ")
      // "mais baixo" fala de volume; sem trocar, pareceria o instrumento.
      .replace(/(?<!\bnao (?:quero|queria|preciso) )\b(mais|bem|muito|tao) baix[oa]\b/g, "$1 quieto")
      .replace(/\s+/g, " ").trim();
    const clauses = joinSections(this.#text).split(/\s*(?:[,;.]|\be tambem\b|\be depois\b(?! d[aeo]s?\b)|\bdepois\b(?! d[aeo]s?\b)|\bmas\b|\be\b)\s*/).filter(Boolean);
    const calls: ToolCall[] = [];
    const problems: string[] = [];
    let where = "";
    for (let i = 0; i < clauses.length; i++) {
      let clause = clauses[i]!;
      // "tira tudo, menos a bateria e o baixo" é um pedido só.
      while (clauses[i + 1] && this.#continuesException(clause, clauses[i + 1]!)) clause += ` ${clauses[++i]}`;
      // Em "tira o baixo e a bateria da introdução", a seção vale para os dois.
      while (clauses[i + 1] && this.#sharesSection(clause, clauses[i + 1]!)) clause += ` & ${clauses[++i]}`;
      // "No verso, só o teclado" e "coloca um coral, só no refrão": quem toca e onde vieram separados.
      const [here, next] = [clause, clauses[i + 1] ?? ""];
      if ((this.#isPlace(here) && instrumentsIn(next).length > 0) || (this.#isPlace(next) && instrumentsIn(here).length > 0 && this.#sectionsIn(here).length === 0)) clause += ` ${clauses[++i]}`;
      while (clauses[i + 1] && instrumentsIn(clause).length > 0 && this.#sectionsIn(clause).length > 0 && this.#sectionsIn(clauses[i + 1]!).length === 0 && this.#isJustNames(clauses[i + 1]!)) clause += ` & ${clauses[++i]}`;
      while (/\bsem\b/.test(clause) && this.#sectionsIn(clause).length > 0 && /^sem /.test(clauses[i + 1] ?? "") && this.#isJustNames(clauses[i + 1]!.slice(4))) clause += ` & ${clauses[++i]}`;
      // "No verso entra o coral e sai a bateria": o lugar continua valendo.
      const place = this.#sectionsIn(clause);
      if (place.length > 0) where = clause.slice(place[0]!.index, place.at(-1)!.end);
      else if (where && /\b(?:entr\w+|sai|saem)\b/.test(clause) && instrumentsIn(clause).length > 0) clause += ` no ${where}`;
      const reading = this.#clause(clause);
      // Obedecer só ao resto do pedido poderia fazer o contrário do que a pessoa quer.
      if (reading === HELP_NOT) return { calls: [], text: HELP_NOT };
      if (typeof reading === "string") problems.push(reading);
      else if (reading) calls.push(...reading);
      // Falta o canto: o pedido inteiro volta junto com ele, então nada mais vai agora.
      if (calls.at(-1)?.tool === "ask_user") return { calls: calls.slice(-1) };
    }
    const { capture } = this.#input;
    if (calls.length === 0 && problems.length === 0 && capture) {
      // Cantou e escreveu algo que não entendo: o canto em si já é um pedido.
      if (capture.notes.length > 0) calls.push(...this.#add({ instrument: "electric_piano", name: "teclado", index: 0 }));
      else if (capture.hits.length > 0) calls.push(...this.#add({ instrument: "drum_kit", name: "bateria", index: 0 }));
    }
    if (calls.length === 0) return { calls, text: problems[0] ?? HELP };
    if (problems.length > 0) calls.push({ tool: "ask_user", args: { question: problems[0] } });
    return { calls: calls.map((call) => this.#inRepeated(call)) };
  }

  /** Com uma seção se repetindo, a pessoa está trabalhando só nela. */
  #inRepeated(call: ToolCall): ToolCall {
    const { repeating, sectionId } = this.#input.context, args = call.args as { sections?: string[] };
    if (call.tool !== "add_part" || args.sections || !repeating || !this.#input.song.sections?.some((s) => s.id === sectionId) || /\bmusica (inteira|toda)\b/.test(this.#text)) return call;
    return { ...call, args: { ...args, sections: [sectionId] } };
  }

  #clause(c: string): Reading {
    const sections = this.#sectionChange(c);
    if (sections !== undefined) return sections;
    if (NEGATION.test(c) && c !== "nao" && !/\bnao era isso\b/.test(c)) {
      const unwanted = UNWANTED.exec(c)?.[1];
      // "Tira a guitarra, não quero mais ela" só dá o motivo do que já foi pedido.
      if (unwanted && /^(el[ea]s?|isso)$/.test(unwanted)) return this.#again ? [] : this.#clause(`tira ${unwanted}`);
      return unwanted && this.#isJustNames(unwanted, true) ? this.#clause(`tira ${unwanted}`) : HELP_NOT;
    }
    const exception = this.#exception(c);
    if (exception) {
      const { everything, spared } = exception;
      if (!this.#isJustNames(spared)) return "Não entendi quem fica de fora. Diga o nome, como “tira tudo menos o baixo”.";
      const { parts, missing } = this.#cite(spared);
      if (missing) return missing;
      if (KEEP.test(everything)) return parts.map((part) => ({ tool: "mix_part", args: { part_id: part.id, muted: true } }));
      this.#spared = new Set(parts);
      const reading = this.#clause(everything);
      this.#spared.clear();
      return reading;
    }
    const mentions = instrumentsIn(c);
    if (/\b(qual|que|quantos?)\b.*\b(tom|bpm|andamento|velocidade)\b/.test(c)) {
      return `A música está em ${keyLabel(this.#song.key)}, a ${this.#song.bpm} BPM.`;
    }
    if (/\b(do comeco|do inicio|recomeca\w*|reinicia\w*)\b|\bvolta (para o|pro|ao) (comeco|inicio)\b/.test(c)) return [{ tool: "transport", args: { action: "restart" } }];
    if (/^(para|pare|parar|pausa|pausar|pause|stop|espera)( (a musica|o som|o loop|tudo|agora|de tocar|um pou(co|quinho)|um instante))*$/.test(c)) return [{ tool: "transport", args: { action: "pause" } }];
    if (/^(agora )?(pode )?(toca|tocar|play|da (o )?play|solta|continua|roda|comeca)( (a musica|o som|o loop|tudo|agora|de novo|(pra|para) (eu ouvir|mim|gente)))*$/.test(c)) return [{ tool: "transport", args: { action: "play" } }];
    if (/\b(refaz\w*|refaca)\b/.test(c) && mentions.length === 0) return [{ tool: "history", args: { action: "redo" } }];
    if (/\b(desfaz\w*|desfaca|cancela|anula)\b|\bvolta(r)? atras\b|\bvolta (como|ao que)\b|\bnao era isso\b|^volta$/.test(c)) {
      const times = clamp(Number(/\b(\d+)\b/.exec(c)?.[1] ?? 1), 1, 10);
      return Array.from({ length: times }, () => ({ tool: "history", args: { action: "undo" } }));
    }

    const key = keyIn(c, this.#song.key.mode);
    if (key) {
      this.#song = { ...this.#song, key };
      const change = { tool: "set_song", args: { key } };
      if (!mentions[0] || !this.#isNew(c, mentions[0])) return [change];
      const { tonic, mode } = this.#input.song.key;
      const added = this.#addWithMix(c, mentions[0]);
      return key.tonic === tonic && key.mode === mode ? added : [change, ...added];
    }
    return this.#songChange(c) ?? this.#partChange(c, mentions);
  }

  // ---------- Seções ----------

  #sectionsIn(c: string): SpokenSection[] { return sectionsIn(c, this.#song, this.#input.context.sectionId); }
  /** Só diz o lugar: "no verso", "só no refrão", "entrando no refrão". */
  #isPlace(clause: string): boolean {
    const found = this.#sectionsIn(clause);
    return found.length > 0 && /\b(?:n[oa]s?|nessa|nesta|depois|a partir) /.test(clause) && ONLY_VERBS.test(withoutSections(clause, found));
  }
  #sharesSection(clause: string, next: string): boolean {
    const found = this.#sectionsIn(next);
    return found.length > 0 && instrumentsIn(clause).length > 0 && this.#sectionsIn(clause).length === 0 && /^(?:(?:[oa]s?|uma?) )?[^ ]+(?: [^ ]+)?$/.test(withoutSections(next, found)) && instrumentsIn(next).length > 0
      && !MUTE.test(next) && !ADD.test(next);
  }
  /** Os pedidos seguintes já encontram as seções como este as deixou. */
  #do(...calls: ToolCall[]): ToolCall[] {
    for (const { tool, args } of calls) {
      const parsed = parseCommand(tool, args);
      if (!parsed.ok || !isSongCommand(parsed.command)) continue;
      const done = applyCommand({ ...this.#song, parts: this.#parts as Part[] }, parsed.command, { newId: () => "" });
      if (done.ok) this.#song = { ...this.#song, sections: done.song.sections };
    }
    return calls;
  }
  /** "O segundo verso" pode faltar em uma música que tem um. */
  #noSection(name: string): string {
    const sections = this.#song.sections!;
    if (sections.some((s) => s.name === name)) return `Não achei essa seção. A música tem: ${listOf(sections.map((s) => sectionLabel(sections, s)))}.`;
    return `Não achei ${name} na música. Ela tem: ${this.#sectionNames()}. Para criar, diga “acrescenta ${isFeminine(name) ? "uma" : "um"} ${name.toLowerCase()}”.`;
  }
  #sectionNames = (): string => listOf([...new Set(this.#song.sections?.map((s) => s.name))]);

  /** undefined: o trecho não fala de seções. */
  #sectionChange(c: string): Reading | undefined {
    const { sections } = this.#song, found = this.#sectionsIn(c);
    const bare = withoutSections(c, found), mentions = instrumentsIn(bare);
    if (sections && /\bpara de repetir\b|\bnao repet\w+\b/.test(c)) return [{ tool: "transport", args: { action: "play", repeat: false } }];
    if ((found.length > 0 || STRUCTURE.test(c)) && NEGATION.test(c) && (!NOT_THERE.test(c) || REMOVE.test(c) || MUTE.test(c))) return HELP_NOT;
    if (found.length === 0) {
      if (sections && /\bmusica (inteira|toda|completa)\b/.test(c) && GO.test(c) && mentions.length === 0) return [{ tool: "transport", args: { action: "restart", repeat: false } }];
      if (sections && mentions.length === 0 && ONE_LOOP.test(c)) return this.#do({ tool: "set_sections", args: { sections: [] } });
      if (!STRUCTURE.test(c) || mentions.length > 0) return undefined;
      if (/\b(qual|quais|que|quantas)\b/.test(c)) return sections ? `A música tem: ${this.#sectionNames()}.` : NO_SECTIONS;
      if (MUTE.test(c) || REMOVE.test(c) || /\bsem\b/.test(c)) return sections ? this.#do({ tool: "set_sections", args: { sections: [] } }) : NO_SECTIONS;
      const length = Number(/\b(\d+) compassos?\b/.exec(c)?.[1]);
      if (sections && length) return this.#do(...sections.map(({ id }) => ({ tool: "edit_section", args: { operation: "update", section_id: id, bars: length } })));
      return sections && !/\b(divid|estrutur)\w+/.test(c) ? null : this.#divide(USUAL_SECTIONS);
    }
    const aboutLast = ONLY_VERBS.test(bare) && /\bn[oa]s? /.test(c);
    if (mentions.length > 0 || aboutLast || (EVERYONE.test(bare) && !STRUCTURE.test(c)) || this.#cite(bare).parts.length > 0) return this.#place(c, bare, mentions, found);
    if (keyIn(c, this.#song.key.mode)) return KEY_IN_SECTION;
    // "Quero introdução, verso, refrão e final": só os nomes, em ordem. Com a música já dividida, dois nomes ainda podem ser outra coisa.
    const listing = found.length > (sections ? 2 : 1) && !BETWEEN.test(c) && !REMOVE.test(c) && !MUTE.test(c) && !GO.test(c) && !COPY.test(c) && !RENAME.test(c) && !SWAP.test(c);
    if (STRUCTURE.test(c) || listing) return this.#divide(namedSections(c, found));
    return this.#editSection(c, found);
  }

  #divide(names: readonly { name: string; bars?: number }[]): ToolCall[] {
    return this.#do({ tool: "set_sections", args: { sections: suggestSections({ ...this.#song, parts: this.#parts as Part[] }, names) } });
  }

  /** Quem toca em cada seção: "o coral entra só no refrão", "na introdução só o teclado". */
  #place(c: string, bare: string, mentions: Mention[], found: SpokenSection[]): Reading {
    const exception = this.#exception(bare), calls: ToolCall[] = [];
    const isNew = (mention: Mention) => !LEAVES.test(c) && !MUTE.test(c) && !REMOVE.test(c) && (this.#isNew(bare, mention) || (typeof this.#resolve(mention.words ?? mention.name) === "string" && (ADD.test(c) || /\bentr\w+/.test(c))));
    const added = exception ? [] : mentions.filter(isNew);
    const { parts, missing } = this.#cite(exception ? exception.spared : added.length > 0 ? "" : bare);
    if (missing) return missing;
    const out = LEAVES.test(c) || MUTE.test(c) || REMOVE.test(c);
    const placing = out || PLACES.test(c) || ADD.test(c) || ONLY.test(c) || UNMUTE.test(c) || /\b(?:antes|depois|a partir) d/.test(c) || this.#isJustNames(bare) || /^(?:e |com )*(?:tudo|todos|todas|todo mundo)$/.test(bare);
    if (added.length === 0 && !exception && (!placing || this.#mixes(bare) || ABOUT_NOTES.test(bare) || (!out && /\b(?:mais|menos) /.test(bare)))) return MIX_IN_SECTION;
    if (this.#song.sections) {
      const lost = found.find((s) => s.missing);
      if (lost) return this.#noSection(lost.name);
    } else {
      calls.push(...this.#do({ tool: "set_sections", args: { sections: firstSections(this.#song, found) } }));
      found = this.#sectionsIn(c);
    }
    const sections = this.#song.sections!;
    let ids = [...new Set(found.flatMap((s) => s.ids))];
    const first = sections.findIndex((s) => ids.includes(s.id));
    const later = /\bdepois d/.test(c) ? sections.slice(first + 1) : /\ba partir d/.test(c) ? sections.slice(first) : null;
    if (later) ids = later.map((s) => s.id);
    // "Não toca antes do refrão" vale para tudo o que vem antes; "entra antes do refrão", para a seção logo antes.
    else if (/\bantes d/.test(c)) ids = sections.slice(out ? 0 : Math.max(0, first - 1), first).map((s) => s.id);
    if (ids.length === 0 && !later) return `Não há nada antes de ${sections[first]?.name ?? "lá"}.`;
    if (ids.length === 0) return `Não há nada depois de ${sections[first]?.name ?? "lá"}.`;

    if (added.length > 0) {
      for (const [i, mention] of added.entries()) {
        const [add, ...rest] = this.#addWithMix(bare.slice(0, added[i + 1]?.index), mention);
        if (add!.tool !== "add_part") return [add!];
        calls.push({ ...add!, args: { ...(add!.args as object), sections: ids } }, ...rest);
      }
      return calls;
    }
    // "Na introdução só o teclado" fala da seção; "o teclado só na introdução", da parte.
    const who = /\b(?:so|somente|apenas) (?:(?:entr|toc|aparec|comec)\w* )?(?:com )?(?:[oa]s? )?(?!(?:n[oa]s?|d[oa]s?|em|nessa|nesta|depois|a partir) )(.+)/.exec(c)?.[1];
    const alone = exception ? !KEEP.test(exception.everything) || GO.test(c) : who !== undefined && !out && this.#cite(who).parts.length > 0;
    if (alone) return [...calls, ...this.#do(...ids.map((id) => ({ tool: "edit_section", args: { operation: "update", section_id: id, parts: parts.map((p) => p.id) } })))];

    let targets = exception ? parts : parts.length > 0 ? parts : EVERYONE.test(bare) ? this.#everyone() : [];
    if (targets.length === 0) {
      const target = this.#resolve("");
      if (!target || typeof target === "string") return `Quem toca aí? A música tem: ${this.#parts.map((p) => p.name).join(", ")}.`;
      targets = [target];
    }
    for (const part of targets) {
      // "Entra no refrão": quem já tocava em tudo passa a esperar por ele; quem estava fora volta.
      const wasOut = sections.some((s) => ids.includes(s.id) && s.silent.includes(part.id));
      const plays = out ? "not" : later || ONLY.test(c) ? "only" : wasOut || targets.length > 1 || UNMUTE.test(c) || /\btambem\b/.test(c) ? "also" : "only";
      calls.push(...this.#do({ tool: "place_part", args: { part_id: part.id, plays, sections: ids } }));
    }
    this.#last = targets.at(-1);
    return calls;
  }
  #mixes = (c: string): boolean => REVERB.test(c) || ECHO.test(c) || DARKER.test(c) || BRIGHTER.test(c) || UP.test(c) || DOWN.test(c);

  /** Ao lado de que seção: "antes do final", "depois do verso", "entre o refrão e o final", "copia para o final". */
  #beside(c: string, found: SpokenSection[]): { side: string | undefined; beside: number } {
    const sections = this.#song.sections ?? [], [first, place, end] = found;
    const at = place ? sections.findIndex((s) => place.ids.includes(s.id)) : -1;
    if (at < 0) return { side: undefined, beside: -1 };
    if (/\bentre\b/.test(c) && end) {
      const between = sections.findIndex((s, i) => place!.ids.includes(s.id) && end.ids.includes(sections[i + 1]?.id ?? ""));
      return { side: "depois", beside: between >= 0 ? between : at };
    }
    if (SWAP.test(c)) return { side: sections.findIndex((s) => first!.ids.includes(s.id)) < at ? "depois" : "antes", beside: at };
    if (/\bcopi/.test(c)) return { side: "antes", beside: at };
    const side = /\b(antes|depois) d/.exec(c)?.[1];
    return { side, beside: side ? at : -1 };
  }

  /** Mudar, tirar, copiar ou tocar uma seção. */
  #editSection(c: string, found: SpokenSection[]): Reading {
    const { sections } = this.#song, first = found[0]!;
    const change = (operation: string, args: object, ids = found.flatMap((s) => s.ids)) => this.#do(...ids.map((section_id) => ({ tool: "edit_section", args: { operation, section_id, ...args } })));
    const length = Number(/\b(\d+) compassos?\b/.exec(c)?.[1]);
    const { side, beside } = this.#beside(c, found);
    const lead = c.slice(0, first.index);
    const wantsNew = NEW_SECTION.test(lead) || (first.missing && ADD.test(c) && !IN_IT.test(lead));
    if (wantsNew && !GO.test(c.replace(/\bcomeca\w*/, ""))) {
      if (!sections) return this.#divide(firstSections(this.#song, found).map((s) => (length && s.name === first.name ? { ...s, bars: length } : s)));
      // "Coloca uma ponte e um final" são duas; em "uma ponte depois do refrão", o refrão só diz o lugar.
      if (beside < 0 && found[1] && BETWEEN.test(c)) return this.#noSection(found[1].name);
      const wanted = beside >= 0 ? [first] : found.filter((s) => s === first || (s.missing && !IN_IT.test(c.slice(0, s.index))));
      return namedSections(c, wanted).flatMap(({ name, bars = length }) => {
        const [section] = suggestSections({ ...this.#song, parts: this.#parts as Part[] }, [{ name, ...(bars && { bars }) }]), now = this.#song.sections!;
        const position = beside >= 0 ? beside + (side === "antes" ? 1 : 2) : name === "Introdução" ? 1 : now.at(-1)!.name === "Final" && name !== "Final" ? now.length : undefined;
        return this.#do({ tool: "edit_section", args: { operation: "add", ...section, ...(position && { position }) } });
      });
    }
    if (!sections) return NO_SECTIONS;
    if (first.missing) return this.#noSection(first.name);
    const called = found[1]?.name ?? /^ (?:para|de|por|como) ([a-z0-9][a-z0-9 -]*)$/.exec(c.slice(first.end))?.[1];
    if (called && (RENAME.test(c) || (found[1]?.missing && CHANGE.test(c)))) return change("update", { name: called.charAt(0).toUpperCase() + called.slice(1) }, first.ids);
    if (COPY.test(c) && !/\brepet/.test(c)) return change("duplicate", beside >= 0 ? { position: beside + (side === "antes" ? 1 : 2) } : {}, first.ids.slice(-1));
    if (beside >= 0) {
      const from = sections.findIndex((s) => s.id === first.ids[0]);
      const position = (from < beside ? beside - 1 : beside) + (side === "antes" ? 1 : 2);
      return change("move", { position }, first.ids.slice(0, 1));
    }
    const times = Number(/\b(\d+) vezes\b/.exec(c)?.[1]) || (/\bdobr[oa]\w*\b|\bmaior\b|\balong\w+|\bmais (?:long|comprid)[oa]\b/.test(c) ? 2 : /\bmetade\b|\bmenor\b|\bencurt\w+|\bmais curt[oa]\b/.test(c) ? 0.5 : 0);
    if (length || times) {
      const sizes = namedSections(c, found);
      return found.flatMap(({ ids }, i) => ids.flatMap((id) => change("update", { bars: sizes[i]!.bars ?? (length || Math.max(1, Math.round(sections.find((s) => s.id === id)!.bars * times))) }, [id])));
    }
    if (REMOVE.test(c) || MUTE.test(c) || /\bnao quer\w+/.test(c)) return change("remove", {});
    const repeat = /\b(repet\w+|fica|loop)\b/.test(c) || (GO.test(c) && ONLY.test(c));
    if (repeat || GO.test(c)) return [{ tool: "transport", args: { action: "play", section_id: first.ids[0], ...(repeat && { repeat }) } }];
    return null;
  }

  /** Todas as partes citadas, a primeira que não existe e o que sobra do trecho sem esses nomes. */
  #cite(c: string): { parts: Target[]; missing: string | undefined; rest: string } {
    const parts = new Set<Target>();
    let missing: string | undefined;
    let rest = ` ${c} `;
    for (const part of [...this.#parts].sort((a, b) => b.name.length - a.name.length)) {
      const name = ` ${plain(part.name)} `;
      if (!rest.includes(name)) continue;
      parts.add(part);
      rest = rest.replaceAll(name, "  ");
    }
    for (const { instrument, name, pattern } of INSTRUMENT_WORDS) {
      const found = pattern.exec(rest)?.[0];
      if (!found) continue;
      rest = rest.replace(found, " ");
      const same = this.#parts.filter((p) => p.instrument === instrument);
      const similar = same.length > 0 ? same : this.#parts.filter((p) => familyOf(instrument).includes(p.instrument));
      if (similar.length === 0) missing ??= notFound(SPOKEN_NAMES[found] ?? name);
      for (const part of similar) parts.add(part);
    }
    return { parts: [...parts], missing, rest: rest.replace(FILLER, " ").trim() };
  }

  #isJustNames(c: string, orEffect = false): boolean {
    const dry = c.replace(REVERB, " ").replace(ECHO, " ");
    const { parts, missing, rest } = this.#cite(orEffect ? dry : c);
    return rest === "" && (parts.length > 0 || missing !== undefined || (orEffect && dry !== c));
  }

  /** Separa "tira tudo" de "a bateria". Em "tudo menos escuro" ninguém fica de fora. */
  #exception(c: string): { everything: string; spared: string } | null {
    const [, everything = "", spared = ""] = EXCEPT.exec(c) ?? [];
    return ALL.test(everything) && (/^(?:[oa]s?|n[oa]s?) /.test(spared) || this.#isJustNames(spared)) ? { everything, spared } : null;
  }

  #continuesException(clause: string, next: string): boolean {
    return this.#exception(clause) ? this.#isJustNames(next) : /^(?:menos|exceto|fora|salvo) /.test(next) && this.#exception(`${clause} ${next}`) !== null;
  }

  /** Andamento e tamanho do loop. */
  #songChange(c: string): Reading {
    if (/\b(ajust|acert|alinh|encaix|quantiz|arrum)\w*/.test(c)) return null;
    const bars = /\bloop\b.*?\b(\d+)\b/.exec(c)?.[1] ?? /\b(\d+|um) compassos?\b/.exec(c)?.[1];
    if (bars) {
      const loopBars = LOOP_BARS.find((n) => n === (bars === "um" ? 1 : Number(bars)));
      if (!loopBars) return "O loop pode ter 1, 2, 4 ou 8 compassos.";
      this.#song = { ...this.#song, loopBars };
      return [{ tool: "set_song", args: { loop_bars: loopBars } }];
    }
    const aboutTempo = /\b(bpm|andamento|velocidade|tempo|batidas por minuto)\b/.test(c);
    const number = /\b(\d{2,3})\b/.exec(c)?.[1];
    let bpm: number;
    if (aboutTempo && number) bpm = Number(number);
    else {
      const faster = /\b(aceler\w+|mais rapid\w+|mais depressa|mais ligeir\w+)\b/.test(c) || (aboutTempo && UP.test(c));
      const slower = /\b(desaceler\w+|mais lent\w+|mais devagar)\b/.test(c) || (aboutTempo && DOWN.test(c));
      if (!faster && !slower) return aboutTempo && CHANGE.test(c) ? "Para quantos BPM? Escreva, por exemplo, “120 BPM”." : null;
      const factor = 1 + (slower ? -1 : 1) * amount(c, 0.05, 0.1, 0.2);
      bpm = clamp(Math.round(this.#song.bpm * factor), BPM_RANGE.min, BPM_RANGE.max);
    }
    if (bpm < BPM_RANGE.min || bpm > BPM_RANGE.max) return `O andamento vai de ${BPM_RANGE.min} a ${BPM_RANGE.max} BPM.`;
    this.#song = { ...this.#song, bpm };
    return [{ tool: "set_song", args: { bpm } }];
  }

  #partChange(c: string, mentions: Mention[]): Reading {
    const mention = mentions[0];
    const swap = /^(.*)\bcom (?:o )?som de\b(.*)$/.exec(c) ?? (CHANGE.test(c) ? /^(.*)\b(?:por|pel[oa]|para|pra|pro|em|num|numa)\b(.*)$/.exec(c) : null);
    const next = swap && instrumentsIn(swap[2]!)[0]?.instrument;
    if (OTHER_TIMBRE.test(c) && (!next || /\b(outro|proximo)\b/.test(c))) return this.#on(c, (part) => [setSound(part, (swap && soundIn(swap[2]!, part)) ?? nextTimbre(part))]);
    if (mention && this.#isNew(c, mention)) return this.#addWithMix(c, mention);

    if (/\b(refaz\w*|refaca|regrava\w*)\b/.test(c)) return this.#on(c, (part) => [this.#replace(part)]);
    if (/\b(ajust|acert|alinh|encaix|quantiz|arrum)\w*/.test(c)) return this.#on(c, (part) => [edit(part, { operation: "quantize", strength: 1, step_beats: 0.25 })]);
    const note = this.#noteChange(c);
    if (note) return note;

    if (swap) {
      const target = this.#resolve(swap[1]!);
      if (next || (typeof target === "object" && soundIn(swap[2]!, target))) return this.#on(swap[1]!, (part) => [setSound(part, soundIn(swap[2]!, part, next)!)]);
    }
    if (CHANGE.test(c) && mention && SHOWN.test(c)) return this.#on(c, (part) => [this.#replace(part)]);
    if (/\bnotas?\b/.test(c)) {
      if (/\b(curt|picad)\w+/.test(c)) return this.#on(c, (part) => [edit(part, { operation: "stretch", factor: 0.5 })]);
      if (/\b(comprid|long|ligad)\w+/.test(c)) return this.#on(c, (part) => [edit(part, { operation: "stretch", factor: 1.5 })]);
    }

    const pitch = this.#transpose(c);
    if (pitch) return pitch;
    if (/\b(arpej|dedilh|acorde)\w*/.test(c) && !mention && this.#last && this.#added.has(this.#last)) return [];
    if (/\b(arpej|dedilh)\w*/.test(c) && (mention || !ADD.test(c))) return this.#on(c, (part) => [edit(part, { operation: "arpeggiate", pattern: arpeggioIn(c), step_beats: /\brapid/.test(c) ? 0.25 : 0.5 })]);
    if (/\bacordes?\b/.test(c) && CHANGE.test(c)) return this.#on(c, (part) => [edit(part, { operation: "arpeggiate", pattern: "block_chords" })]);
    if (REMOVE.test(c)) return this.#on(c, (part) => [{ tool: "remove_part", args: { part_id: part.id } }]);

    const mix = this.#mix(c);
    if (mix) return this.#on(c, mix, /\bvolume\b/.test(c) || UP.test(c) || DOWN.test(c));
    const timbre = this.#timbreChange(c, mention);
    if (timbre) return timbre;
    if (/\b(mais chei[oa]|encorpad[oa])\b/.test(c)) return this.#add({ instrument: "synth_pad", name: "pad", index: 0 });

    if (this.#again && mention && !ADD.test(c)) return this.#on(c, this.#again);
    if (mention && (ADD.test(c) || SHOWN.test(c) || mention.index === 0)) return this.#addWithMix(c, mention);
    if (ADD.test(c)) {
      if (/\bdedilhado\b/.test(c)) return this.#addWithMix(c, { instrument: "pluck", name: "dedilhado", index: 0 });
      if (/\b(base|arpejo)\b/.test(c)) return this.#addWithMix(c, { instrument: "electric_piano", name: "teclado", index: 0 });
      if (/\bacordes?\b/.test(c)) return this.#addWithMix(c, { instrument: "piano", name: "piano", index: 0 });
    }
    if (CHANGE.test(c) && /\bnota\b/.test(c)) return "Qual nota, e de qual instrumento? Escreva, por exemplo, “a última nota do teclado mais aguda”.";
    // "O violão ficou fora do tempo, acerta ele": a ação vem no trecho seguinte.
    const target = mention && this.#resolve(c);
    if (target && typeof target !== "string") this.#last = target;
    return null;
  }

  /** "deixa o baixo mais ácido", "bateria 808", "põe distorção na guitarra": outro som para uma parte que já existe. */
  #timbreChange(c: string, mention: Mention | undefined): Reading {
    const target = this.#resolve(c);
    const before = mention ? c.slice(0, mention.index) : "";
    const spoken = timbreIn(mention ? c.replace(mention.words ?? "", " ") : c, typeof target === "object" ? target.instrument : mention?.instrument ?? "piano");
    if (!spoken || target === undefined || !(SHAPE.test(c) || ADD.test(c) || CHANGE.test(c) || /^(?:[oa]s? )?$/.test(before))) return null;
    if (typeof target === "string") return ADD.test(c) || before === "" ? null : target;
    // "Coloca violão de aço" com uma harpa na música pede um violão novo.
    const known = !mention || /\b(?:[oa]s?|[dn][oa]s?|ess[ae]) $/.test(before) || plain(target.name).includes(mention.words ?? "");
    return known ? this.#on(c, (part) => [setSound(part, spoken)]) : null;
  }

  #isNew(c: string, mention: Mention): boolean {
    // "Transforma o que eu cantei num teclado" cria uma parte; "transforma o piano num teclado" só troca o som.
    const changing = CHANGE.test(c) && !(/\bcantei\b|\b(essas|minhas) notas\b/.test(this.#text) && this.#input.capture);
    return NEW.test(c.slice(0, mention.index)) && !changing && !MUTE.test(c.slice(0, mention.index)) && !REMOVE.test(c);
  }

  /** Efeitos, timbre, volume, solo e mudo. Devolve null se o trecho não fala disso. */
  #mix(c: string, isNew = false): Action | null {
    const set = (args: (part: Target) => Record<string, unknown>): Action => (part) => [{ tool: "mix_part", args: { part_id: part.id, ...args(part) } }];
    for (const [effect, pattern] of [["reverb", REVERB], ["echo", ECHO]] as const) {
      if (!pattern.test(c)) continue;
      if (MUTE.test(c) || REMOVE.test(c) || /\bsem\b/.test(c)) return set(() => ({ [effect]: 0 }));
      const change = (DOWN.test(c) || /\bmenos\b/.test(c) ? -1 : 1) * amount(c, 0.1, 0.25, 0.4);
      return set((part) => ({ [effect]: round(clamp((part[effect] ?? 0) + change, 0, 1)) }));
    }
    if (DARKER.test(c) || BRIGHTER.test(c)) {
      const darker = DARKER.test(c) !== /\bmenos\b/.test(c);
      const change = (darker ? 1 : -1) * amount(c, 0.15, 0.3, 0.5);
      return set((part) => ({ darkness: round(clamp((part.darkness ?? 0) + change, 0, 1)) }));
    }
    if (UP.test(c) || DOWN.test(c)) {
      const db = Number(/\b(\d+) ?(db|decibeis)\b/.exec(c)?.[1] ?? amount(c, 3, 5, 9));
      return set(() => ({ volume_change_db: UP.test(c) ? db : -db }));
    }
    if (isNew) return null;
    if (/\bsolo\b|\bsozinh[oa]\b|\bisola\b|\bso (o|a|os|as) |\b(somente|apenas)\b/.test(c)) return set(() => ({ solo: !MUTE.test(c) }));
    if (MUTE.test(c)) return set(() => ({ muted: true }));
    if (UNMUTE.test(c)) return set((part) => ({ muted: false, ...(part.solo && { solo: false }) }));
    return null;
  }

  #transpose(c: string): Reading {
    const unit = /\b(?:(\d+|um|uma|meio) )?(oitavas?|semitons?|semitom|tom|tons)\b/.exec(c);
    const higher = /\bagud\w+/.test(c) || UP.test(c) || /\bacima\b/.test(c);
    const lower = /\b(mais|bem|muito) grave\b|\b(desce|descer|desca|abaixo)\b/.test(c) || DOWN.test(c);
    const onlyPitchWords = /\bagud\w+|\b(mais|bem|muito) grave\b/.test(c);
    if ((!unit && !onlyPitchWords) || higher === lower) return null;
    const size = !unit || unit[2]!.startsWith("oitava") ? 12 : unit[2]!.startsWith("semi") || unit[1] === "meio" ? 1 : 2;
    const semitones = (lower ? -1 : 1) * size * (Number(unit?.[1]) || 1);
    if (Math.abs(semitones) > 36) return "Dá para subir ou descer no máximo três oitavas de uma vez.";

    const target = this.#resolve(c);
    if (typeof target === "string") return target;
    if (target && !ALL.test(c)) {
      return target.instrument === "drum_kit" ? "A bateria não tem notas para subir ou descer." : [edit(target, { operation: "transpose", semitones })];
    }
    const melodic = this.#everyone().filter((p) => p.instrument !== "drum_kit");
    const calls = melodic.map((p) => edit(p, { operation: "transpose", semitones }));
    if (semitones % 12 !== 0) {
      const tonic = TONICS[(TONICS.indexOf(this.#song.key.tonic) + semitones + 48) % 12]!;
      this.#song = { ...this.#song, key: { ...this.#song.key, tonic } };
      calls.push({ tool: "set_song", args: { key: this.#song.key } });
    }
    return calls.length > 0 ? calls : "Ainda não há notas para subir ou descer.";
  }

  /** Muda ou apaga uma nota só. Devolve null se o trecho não fala de uma nota ou não diz o que fazer com ela. */
  #noteChange(c: string): Reading {
    const ref = NOTE_REF.exec(c);
    const index = !ref ? this.#note : ref[1] === "ultima" || ref[3] ? -1 : ref[1] ? ORDINALS.indexOf(ref[1]) : Number(ref[2]) - 1;
    this.#note = undefined;
    // "... e abaixa o baixo" já é outro assunto, não a nota de antes.
    if (index === undefined || (!ref && instrumentsIn(c).length > 0)) return null;
    const rest = c.replace(NOTE_REF, " ");
    if (REMOVE.test(rest) || MUTE.test(rest)) return this.#on(rest, (part) => [edit(part, { operation: "delete_note", note_index: index })]);
    const down = /\bgrave\b|\bdesc[ea]\b/.test(rest) || DOWN.test(rest);
    if (!down && !/\bagud\w+/.test(rest) && !UP.test(rest)) {
      this.#note = index;
      return null;
    }
    const unit = /\b(?:(\d+|um|uma|meio) )?(oitava|semitom|semitons|tom|tons)\b/.exec(rest);
    const size = !unit ? 0 : unit[2] === "oitava" ? 12 : unit[2]!.startsWith("semi") || unit[1] === "meio" ? 1 : 2;
    return this.#on(rest, (part) => {
      const semitones = size > 0 ? size * (Number(unit![1]) || 1) : this.#stepInKey(part, index, down);
      return [edit(part, { operation: "shift_note", note_index: index, semitones: down ? -semitones : semitones })];
    });
  }

  /** Distância até a próxima nota do tom, para a correção não soar errada. */
  #stepInKey(part: Target, index: number, down: boolean): number {
    const midi = pitchToMidi(part.notes?.at(index)?.pitch ?? "");
    if (midi === null) return 2;
    for (let step = 1; step <= 2; step++) if (isInKey(midi + (down ? -step : step), this.#song.key)) return step;
    return 2;
  }

  #addWithMix(c: string, mention: Mention): ToolCall[] {
    const spoken = timbreIn(c.slice(mention.index), mention.instrument);
    const calls = this.#add(mention, spoken?.timbre);
    const added = calls[0]!.tool === "add_part" ? this.#last : undefined;
    // Só ajustes de som: "um baixo com eco", "um teclado mais escuro". Em "pad escuro", o timbre já é escuro.
    const rest = c.slice(0, mention.index) + c.slice(mention.index).replace(/^\w+/, "").replace(spoken?.words ?? "", " ");
    const mix = added ? this.#mix(rest, true) : null;
    return added && mix ? [...calls, ...mix(added)] : calls;
  }

  #add({ instrument: family, name }: Mention, timbre?: TimbreId): ToolCall[] {
    const { capture } = this.#input;
    const instrument = timbre ? TIMBRES[timbre].instrument : family;
    const drums = instrument === "drum_kit";
    const captured = (drums ? capture?.hits.length : capture?.notes.length) ?? 0;
    this.#again = undefined;
    if (captured === 0 && SHOWN.test(this.#text)) {
      const question = drums ? "Aperte “Cantar” e mostre a batida com a boca." : `Aperte “Cantar” e mostre a parte: ${name}.`;
      return [{ tool: "ask_user", args: { question, needs_capture: drums ? "beat" : "melody" } }];
    }
    let label = /\bbase\b/.test(this.#text) && !drums ? `${name} base` : name;
    const same = this.#parts.filter((p) => plain(p.name).startsWith(plain(label))).length;
    if (same > 0) label = `${label} ${same + 1}`;
    const events = captured > 0
      ? { events_from: "captured", ...this.#fill(drums), ...(/\b(num|um|em) arpejo\b/.test(this.#text) && { pattern: arpeggioIn(this.#text) }) }
      : { events_from: "written", ...arrange(instrument, this.#song, this.#text) };
    const part: Target = { id: partIdFor(label, { ...this.#song, parts: this.#parts as Part[] }), name: label, instrument, timbre, reverb: 0.15, echo: 0, darkness: 0 };
    this.#parts.push(part);
    this.#added.add(part);
    this.#last = part;
    return [{ tool: "add_part", args: { name: label, instrument, ...(timbre && { timbre }), ...events } }];
  }

  /** Quem canta mostra a frase uma vez só. Ela se repete até preencher o loop, a não ser que o pedido diga o contrário. */
  #fill(drums: boolean): { repeat_bars?: number } {
    const bars = phraseBars((drums ? this.#input.capture?.hits : this.#input.capture?.notes) ?? [], loopBeats(this.#song));
    return bars < this.#song.loopBars && !/\bso (no|na|uma vez|aqui)\b/.test(withoutSections(this.#text, this.#sectionsIn(this.#text))) ? { repeat_bars: bars } : {};
  }

  #replace(part: Target): ToolCall {
    const { capture } = this.#input;
    const captured = part.instrument === "drum_kit" ? capture?.hits.length : capture?.notes.length;
    if (captured) return { tool: "replace_part_events", args: { part_id: part.id, events_from: "captured", ...this.#fill(part.instrument === "drum_kit") } };
    if (SHOWN.test(this.#text)) return { tool: "ask_user", args: { question: `Aperte “Cantar” e mostre como fica: ${part.name}.`, needs_capture: part.instrument === "drum_kit" ? "beat" : "melody" } };
    // A harmonia vem das outras partes, não da que vai sair.
    const others = { ...this.#song, parts: this.#song.parts.filter((p) => p.id !== part.id) };
    const { notes, hits } = arrange(part.instrument, others, this.#text);
    return { tool: "replace_part_events", args: { part_id: part.id, events_from: "written", notes, hits } };
  }

  #everyone(): Target[] { return this.#parts.filter((p) => !this.#spared.has(p)); }

  /** Aplica a ação à parte citada no trecho, ou a todas. */
  #on(c: string, action: Action, allIfNone = false): Reading {
    if (this.#parts.length === 0) return "A música ainda está vazia. Peça um instrumento, como “coloca um teclado”.";
    const mentions = instrumentsIn(c);
    this.#again = action;
    if (mentions.length === 0 && ALL.test(c)) return this.#everyone().flatMap(action);
    const target = this.#resolve(c);
    if (typeof target === "string") return target;
    if (target) {
      this.#last = target;
      return action(target);
    }
    if (allIfNone) return this.#parts.flatMap(action);
    return `Em qual parte? A música tem: ${this.#parts.map((p) => p.name).join(", ")}.`;
  }

  /** Procura pelo nome, depois pelo instrumento, depois pelo contexto. Texto: citou algo que não existe. */
  #resolve(c: string): Target | string | undefined {
    const newestFirst = [...this.#parts].reverse();
    const named = newestFirst
      .filter((p) => ` ${c} `.includes(` ${plain(p.name)} `))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (named) return named;
    const mention = instrumentsIn(c)[0];
    if (mention) {
      return newestFirst.find((p) => p.instrument === mention.instrument)
        ?? newestFirst.find((p) => familyOf(mention.instrument).includes(p.instrument))
        ?? notFound(mention.name);
    }
    return this.#last ?? this.#parts.find((p) => p.id === this.#input.context.selectedPartId) ?? (this.#parts.length === 1 ? this.#parts[0] : undefined);
  }
}

const edit = (part: Target, args: Record<string, unknown>): ToolCall => ({ tool: "edit_notes", args: { part_id: part.id, ...args } });

type NewSound = Pick<Part, "instrument" | "timbre">;
const setSound = (part: Target, { instrument, timbre }: NewSound): ToolCall => ({ tool: "set_instrument", args: { part_id: part.id, instrument, ...(timbre && { timbre }) } });

function nextTimbre({ instrument, timbre }: Target): NewSound {
  const own = timbresOf(instrument);
  return { instrument, timbre: own[(own.indexOf(timbreOf({ instrument, timbre })) + 1) % own.length] };
}

/** O som pedido em um trecho, para uma parte que já existe. `named` é o instrumento citado nele. */
function soundIn(text: string, part: Target, named?: InstrumentId | null): NewSound | undefined {
  // "Muda a bateria para 808": o 808 sozinho seria um baixo.
  const kit = part.instrument === "drum_kit" ? timbreIn(text, "drum_kit") : undefined;
  const bass = named === "synth_lead" && FAMILIES[0]!.includes(part.instrument);
  const instrument = kit ? "drum_kit" : bass ? "bass_synth" : named ?? part.instrument;
  const spoken = kit ?? timbreIn(text, instrument);
  return spoken ?? (named ? { instrument } : undefined);
}
