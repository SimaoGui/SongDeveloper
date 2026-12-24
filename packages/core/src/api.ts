import { z } from "zod";
import type { CaptureKind } from "./commands.ts";
import { HitSchema, KeySchema, MAX_EVENTS_PER_PART, NoteSchema, SongSchema, VoiceSchema, type Song } from "./song.ts";

/** Contrato HTTP entre navegador e servidor. Todas as rotas ficam em /api. */

export const CaptureSchema = z.object({
  notes: z.array(NoteSchema).max(MAX_EVENTS_PER_PART),
  hits: z.array(HitSchema).max(MAX_EVENTS_PER_PART),
  voice: VoiceSchema.optional(),
  /** O tom em que a tela entendeu o canto. */
  key: KeySchema.optional(),
});

/** POST /api/turn: uma fala, com ou sem canto. Precisa de texto ou áudio. */
export const TurnRequestSchema = z.object({
  text: z.string().trim().min(1).max(2000).optional(),
  audio: z.object({ mimeType: z.enum(["audio/wav", "audio/webm", "audio/ogg"]), base64: z.string().min(1).max(14_000_000) }).optional(),
  capture: CaptureSchema.optional(),
  context: z.object({
    playing: z.boolean(), positionBeat: z.number().min(0), selectedPartId: z.string().optional(),
    /** A seção em que a barra de tocar está. */
    sectionId: z.string().optional(),
    /** Ela está se repetindo, para a pessoa trabalhar só nela. */
    repeating: z.boolean().optional(),
  }),
}).refine((r) => r.text || r.audio, "envie texto ou áudio");
export type TurnRequest = z.infer<typeof TurnRequestSchema>;

/** POST /api/command: um comando vindo de um botão da tela, com o canto se ele o usar. Não passa pelo Helium. Responde TurnResponse. */
export const CommandRequestSchema = z.object({ tool: z.string(), args: z.unknown(), capture: CaptureSchema.optional() });
export type CommandRequest = z.infer<typeof CommandRequestSchema>;

/** POST /api/open: a música guardada em um WAV baixado do app entra no lugar da atual, e dá para desfazer. Responde SongView. */
export const OpenRequestSchema = z.object({
  song: SongSchema
    .refine(({ parts }) => new Set(parts.map((p) => p.id)).size === parts.length, "há partes repetidas")
    .refine(({ sections = [] }) => new Set(sections.map((s) => s.id)).size === sections.length, "há seções repetidas"),
});

export interface ActionResult { tool: string; args: unknown; ok: boolean; message: string }
export interface SongView {
  song: Song;
  canUndo: boolean;
  canRedo: boolean;
  /** Cresce a cada mudança. A tela ignora respostas com número menor que o que já mostra. */
  revision: number;
  /** Presente quando a última mudança não pôde ser gravada no disco. A tela avisa a pessoa. */
  unsaved?: true;
}

export interface TurnResponse extends SongView {
  actions: ActionResult[];
  transport?: "play" | "pause" | "restart";
  /** Para que seção ir, junto com `transport`. */
  section?: string;
  /** Repetir só uma seção, ou voltar à música inteira. */
  repeat?: boolean;
  question?: string;
  /**
   * A pessoa disse "assim", mas ainda não cantou. A tela guarda o pedido e o reenvia inteiro com o canto,
   * por isso nada do pedido é aplicado nesta resposta.
   */
  needsCapture?: CaptureKind;
  /** Frase curta em português para mostrar à pessoa. */
  say: string;
  brain: BrainKind;
  latencyMs: number;
  usage?: { inputTokens: number; outputTokens: number; usd: number };
}

export type BrainKind = "helium" | "offline";
/** GET /api/health */
export interface Health { ok: true; brain: BrainKind; model: string | null }
/** Corpo de qualquer resposta com status 4xx ou 5xx. A música atual nunca muda quando há erro. */
export interface ApiError { error: string }

/** POST /api/samples: gravação guiada da Fase 0, salva em data/samples/<id>.wav. Responde SampleList. */
export const SampleUploadSchema = z.object({
  id: z.string().regex(/^(melodia|batida|pedido|calibracao)-[a-z0-9-]{1,40}$/),
  wavBase64: z.string().min(1).max(14_000_000),
});
export interface SampleList { recorded: string[] }
