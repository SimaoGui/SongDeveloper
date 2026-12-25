import { z } from "zod";
import { BPM_RANGE, DRUMS, HitSchema, INSTRUMENTS, KeySchema, NoteSchema, type InstrumentId } from "./song.ts";
import { TIMBRE_IDS, TIMBRES, timbresOf, type TimbreId } from "./timbres.ts";

/**
 * As funções que o Helium pode chamar. A descrição de cada campo vai para o modelo,
 * por isso está em inglês; os textos mostrados à pessoa ficam em apply.ts, em português.
 */
export const PATTERNS = ["as_is", "arpeggio_up", "arpeggio_down", "arpeggio_updown", "block_chords"] as const;
/** O que a pessoa vai gravar: uma melodia cantada ou uma batida com a boca. */
export const CAPTURE_KINDS = ["melody", "beat"] as const;
export type CaptureKind = (typeof CAPTURE_KINDS)[number];
export type Pattern = (typeof PATTERNS)[number];
const partId = z.string().min(1).describe("Id of an existing part, exactly as listed in the song state.");
const stepBeats = z.number().min(0.125).max(4);
const repeatBars = z.union([z.literal(1), z.literal(2), z.literal(4)]);
const REPEAT_HELP = "Repeat the phrase to fill the loop. Value: length of the phrase in bars. Use it when the person sang fewer bars than the loop has, unless they want the rest empty.";

/** "piano: grand_piano (acoustic grand), bright_piano (...)". */
const TIMBRE_HELP = INSTRUMENTS.map((i) => `${i}: ${timbresOf(i).map((id) => `${id} (${TIMBRES[id].hint})`).join(", ")}`).join(". ");

const TOOL_SPECS = {
  add_part: {
    description:
      "Add a new instrument part to the loop. Use events_from='captured' whenever the person sang, hummed or beatboxed the part: the detected notes or hits are used exactly as measured, never retype them. Use 'written' only when the person asked you to compose it.",
    schema: z.object({
      name: z.string().min(1).max(60).describe("Short name in Brazilian Portuguese, e.g. 'teclado base'."),
      instrument: z.enum(INSTRUMENTS),
      timbre: z.enum(TIMBRE_IDS).optional().describe(`The exact sound. Send it when the request names or suggests one; without it the first of the instrument plays. It must belong to the instrument. ${TIMBRE_HELP}.`),
      events_from: z.enum(["captured", "written"]),
      notes: z.array(NoteSchema.omit({ sungHz: true })).max(256).optional().describe("Only for written melodic parts. Beats from the start of the loop."),
      hits: z.array(HitSchema).max(256).optional().describe(`Only for written drum_kit parts. Drums: ${DRUMS.join(", ")}.`),
      pattern: z.enum(PATTERNS).default("as_is").describe("Turn the notes into an arpeggio or block chords. as_is keeps the rhythm."),
      step_beats: stepBeats.default(0.5).describe("Length of each arpeggio step in beats: 0.5 = eighth note, 0.25 = sixteenth."),
      repeat_bars: repeatBars.optional().describe(REPEAT_HELP),
    }),
  },
  replace_part_events: {
    description: "Replace all notes or hits of an existing part, keeping its instrument and mix. Same events_from rule as add_part.",
    schema: z.object({
      part_id: partId,
      events_from: z.enum(["captured", "written"]),
      notes: z.array(NoteSchema.omit({ sungHz: true })).max(256).optional(),
      hits: z.array(HitSchema).max(256).optional(),
      pattern: z.enum(PATTERNS).default("as_is").describe("Same as in add_part."),
      step_beats: stepBeats.default(0.5),
      repeat_bars: repeatBars.optional().describe(REPEAT_HELP),
    }),
  },
  edit_notes: {
    description:
      "Change notes of an existing part. transpose: semitones. shift_note: move one note by semitones, note_index is 0-based and -1 is the last. quantize: strength 0-1 and step_beats grid. arpeggiate: pattern and step_beats. stretch: factor on note lengths (0.5 = shorter). delete_note: note_index. repeat: take the first repeat_bars bars that have music and repeat them to fill the loop.",
    schema: z.object({
      part_id: partId,
      operation: z.enum(["transpose", "shift_note", "quantize", "arpeggiate", "stretch", "delete_note", "repeat"]),
      semitones: z.number().int().min(-36).max(36).optional(),
      note_index: z.number().int().min(-1).optional(),
      strength: z.number().min(0).max(1).optional(),
      step_beats: stepBeats.optional(),
      pattern: z.enum(PATTERNS).optional(),
      factor: z.number().min(0.1).max(8).optional(),
      repeat_bars: repeatBars.optional(),
      only_here: z.boolean().optional().describe("shift_note and delete_note change every repetition of a repeated phrase. Send true to change only this one."),
    }),
  },
  set_instrument: {
    description: "Change the instrument or the timbre of a part and keep its notes. A timbre alone is enough: it already determines the instrument.",
    schema: z.object({ part_id: partId, instrument: z.enum(INSTRUMENTS).optional(), timbre: z.enum(TIMBRE_IDS).optional().describe("Same ids as in add_part.") }),
  },
  mix_part: {
    description: "Change how a part sounds in the mix. 'A little' is 3 dB. Only send the fields that change.",
    schema: z.object({
      part_id: partId,
      volume_db: z.number().min(-40).max(6).optional().describe("Absolute volume."),
      volume_change_db: z.number().min(-40).max(40).optional().describe("Relative change."),
      muted: z.boolean().optional(),
      solo: z.boolean().optional(),
      darkness: z.number().min(0).max(1).optional().describe("0 bright, 1 very dark."),
      reverb: z.number().min(0).max(1).optional(),
      echo: z.number().min(0).max(1).optional(),
    }),
  },
  remove_part: { description: "Delete a part. For 'tira' or 'silencia' prefer mix_part with muted=true.", schema: z.object({ part_id: partId }) },
  set_song: {
    description: "Change tempo, key or loop length. Only send the fields that change. Changing the key does not transpose existing notes. A longer loop repeats every existing part to fill the new bars; a shorter one cuts them.",
    schema: z.object({
      bpm: z.number().min(BPM_RANGE.min).max(BPM_RANGE.max).optional(),
      key: KeySchema.optional(),
      loop_bars: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8)]).optional(),
    }),
  },
  transport: { description: "Control playback.", schema: z.object({ action: z.enum(["play", "pause", "restart"]) }) },
  history: { description: "Undo or redo the last change.", schema: z.object({ action: z.enum(["undo", "redo"]) }) },
  ask_user: {
    description:
      "Ask one short question in Brazilian Portuguese, only when acting on a guess would likely be wrong. If the person says they will show the part ('assim', 'desse jeito') but nothing was captured, send needs_capture and invite them to show it.",
    schema: z.object({ question: z.string().min(1).max(200), needs_capture: z.enum(CAPTURE_KINDS).optional().describe("What the person should record next: melody for notes, beat for drums made with the mouth.") }),
  },
} as const;

export type ToolName = keyof typeof TOOL_SPECS;
export const TOOL_NAMES = Object.keys(TOOL_SPECS) as ToolName[];
export type ToolArgs<T extends ToolName> = z.output<(typeof TOOL_SPECS)[T]["schema"]>;
export type Command = { [T in ToolName]: { tool: T; args: ToolArgs<T> } }[ToolName];

export type ParsedCommand = { ok: true; command: Command } | { ok: false; tool: string; error: string };

/** Valida uma chamada vinda do modelo ou da tela. Nunca lança exceção. */
export function parseCommand(tool: string, args: unknown): ParsedCommand {
  if (!Object.hasOwn(TOOL_SPECS, tool)) return { ok: false, tool, error: `função desconhecida: ${tool}` };
  const result = TOOL_SPECS[tool as ToolName].schema.safeParse(args ?? {});
  if (!result.success) {
    const detail = result.error.issues.map((i) => `${i.path.join(".") || "args"}: ${i.message}`).join("; ");
    return { ok: false, tool, error: detail };
  }
  const data = result.data as { instrument?: InstrumentId; timbre?: TimbreId };
  // O timbre já diz qual é o instrumento, e vale mais que ele quando os dois discordam.
  if (data.timbre) data.instrument = TIMBRES[data.timbre].instrument;
  return { ok: true, command: { tool, args: data } as Command };
}

/**
 * O Gemini aceita só parte do JSON Schema. Troca `const` por `enum` e `exclusiveMinimum` por `minimum`,
 * e tira `default`. A validação completa continua em parseCommand.
 */
function toGeminiSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(toGeminiSchema);
  if (node === null || typeof node !== "object") return node;
  const { $schema: _s, default: _d, const: constant, exclusiveMinimum, ...rest } = node as Record<string, unknown>;
  const options = rest.anyOf as { type?: string; const?: unknown }[] | undefined;
  if (options?.every((o) => o.const !== undefined)) {
    const { anyOf: _a, ...other } = rest;
    return { ...other, type: options[0]!.type, enum: options.map((o) => o.const) };
  }
  const out = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, toGeminiSchema(v)]));
  if (constant !== undefined) out.enum = [constant];
  if (exclusiveMinimum !== undefined) out.minimum = exclusiveMinimum;
  return out;
}

/** Declarações no formato que o SDK do Gemini espera em functionDeclarations. */
export function toolDeclarations(): { name: ToolName; description: string; parametersJsonSchema: unknown }[] {
  return TOOL_NAMES.map((name) => {
    const schema = z.toJSONSchema(TOOL_SPECS[name].schema, { io: "input", unrepresentable: "any" });
    return { name, description: TOOL_SPECS[name].description, parametersJsonSchema: toGeminiSchema(schema) };
  });
}
