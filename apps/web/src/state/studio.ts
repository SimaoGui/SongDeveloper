import { emptySong, type ActionResult, type BrainKind, type Capture, type Health, type Song, type SongView, type ToolName, type TurnRequest, type TurnResponse } from "@songdev/core";
import { create } from "zustand";
import { api, errorText } from "../api/client.ts";
import { currentRoute } from "../app/route.ts";
import type { Engine } from "../audio/engine.ts";
import { currentEngine, studioEngine, whenEngineStarts } from "./audio.ts";

export interface LogEntry {
  id: number;
  /** O que a pessoa pediu; null quando foi falado, porque o texto não volta do servidor. */
  asked: string | null;
  sang: boolean;
  say: string;
  actions: ActionResult[];
  question: string | null;
  failed: boolean;
  latencyMs: number | null;
  brain: BrainKind | null;
}
export type SamplesState = "off" | "loading" | "on" | "failed";

interface StudioState extends SongView {
  status: "loading" | "ready" | "unreachable";
  health: Health | null;
  log: LogEntry[];
  thinking: boolean;
  playing: boolean;
  metronome: boolean;
  waiting: ReadonlySet<string>;
  /** Partes que acabaram de ganhar notas: a tela mostra as notas pousando na faixa. */
  landed: ReadonlyMap<string, number>;
  notice: string | null;
  samples: SamplesState;
  selected: string | null;
}

export const useStudio = create<StudioState>(() => ({
  song: emptySong(), revision: 0, canUndo: false, canRedo: false, status: "loading", health: null, log: [], thinking: false,
  playing: false, metronome: false, waiting: new Set(), landed: new Map(), notice: null, samples: "off", selected: null,
}));
const set = useStudio.setState;
const get = useStudio.getState;

whenEngineStarts((engine) => {
  engine.setSong(get().song);
  engine.metronome = get().metronome;
  engine.subscribe(() => set({ playing: engine.playing, waiting: engine.pending }));
});

const eventsOf = (song: Song) => new Map(song.parts.map((p) => [p.id, JSON.stringify([p.notes, p.hits])]));

/**
 * O servidor é o dono da música: o que ele devolve substitui o que está na tela.
 * Uma resposta lenta pode chegar depois de outra mais nova; pela revisão ela é reconhecida e deixada de lado.
 */
export function receive({ song, revision, canUndo, canRedo, unsaved }: SongView, { landing = true } = {}): void {
  if (revision < get().revision) return;
  const before = eventsOf(get().song);
  const changed = landing ? [...eventsOf(song)].filter(([id, events]) => before.get(id) !== events).map(([id]) => id) : [];
  const landed = changed.length > 0 ? new Map([...get().landed, ...changed.map((id) => [id, Date.now()] as const)]) : get().landed;
  const selected = song.parts.some((p) => p.id === get().selected) ? get().selected : null;
  set({ song, revision, canUndo, canRedo, landed, selected, unsaved });
  currentEngine()?.setSong(song);
}

const RETRY_MS = 2500;
let retry: ReturnType<typeof setTimeout> | undefined;

/** Busca a música e o estado do servidor. Com ele fora do ar, continua tentando, e avisa só na primeira vez. */
export async function loadStudio(): Promise<void> {
  clearTimeout(retry);
  try {
    const [view, health] = await Promise.all([api.song(), api.health()]);
    receive(view, { landing: false });
    // O aviso de servidor desligado sai sozinho; os outros ficam até a pessoa ler.
    set({ health, ...(get().status === "unreachable" ? { notice: null } : {}), status: "ready" });
  } catch (error) {
    if (get().status !== "unreachable") set({ status: "unreachable", notice: errorText(error) });
    clearTimeout(retry);
    retry = setTimeout(() => void loadStudio(), RETRY_MS);
  }
}

/** Com a aba escondida, outra aba pode ter mudado a música, ou o servidor pode ter caído. */
export function followVisibility(): () => void {
  const check = () => { if (document.visibilityState === "visible" && get().status !== "loading") void loadStudio(); };
  document.addEventListener("visibilitychange", check);
  return () => document.removeEventListener("visibilitychange", check);
}

/** Sem a chave do Gemini, o servidor não entende áudio. */
export const needsKey = (): boolean => get().health?.brain === "offline";

let commands: Promise<unknown> = Promise.resolve();
/** Botões e controles. Um de cada vez, na ordem em que foram usados. */
export function command(tool: ToolName, args: Record<string, unknown>): Promise<boolean> {
  // Corrigir uma nota de cada vez não é chegada de notas novas: a faixa fica parada, e o foco onde está.
  const landing = !(tool === "edit_notes" && (args.operation === "shift_note" || args.operation === "delete_note"));
  const run = commands.then(async () => {
    try {
      receive(await api.command(tool, args), { landing });
      set({ notice: null });
      return true;
    } catch (error) {
      set({ notice: errorText(error) });
      void loadStudio();
      return false;
    }
  });
  commands = run;
  return run;
}
/** Espera os comandos já enviados. */
export const commandsDone = (): Promise<unknown> => commands;

let entries = 0;
const note = (entry: Omit<LogEntry, "id">) => set({ log: [...get().log, { ...entry, id: ++entries }].slice(-40) });

export interface Ask { text?: string | undefined; audio?: TurnRequest["audio"] }

/** Envia um pedido em texto ou fala, com o canto se houver. Devolve null em caso de erro. */
export async function askTurn(ask: Ask, capture?: Capture): Promise<TurnResponse | null> {
  const engine = currentEngine();
  const position = engine?.position();
  const { selected } = get();
  set({ thinking: true, notice: null });
  const base = { asked: ask.text ?? null, sang: capture !== undefined };
  try {
    const response = await api.turn({
      ...(ask.text ? { text: ask.text } : {}), ...(ask.audio ? { audio: ask.audio } : {}), ...(capture ? { capture } : {}),
      context: { playing: get().playing, positionBeat: Math.max(0, position?.beat ?? 0), ...(selected ? { selectedPartId: selected } : {}) },
    });
    receive(response);
    note({
      ...base, say: response.say, actions: response.actions, failed: false, latencyMs: response.latencyMs, brain: response.brain,
      question: response.question && response.question !== response.say ? response.question : null,
    });
    await follow(response);
    return response;
  } catch (error) {
    note({ ...base, say: errorText(error), actions: [], question: null, failed: true, latencyMs: null, brain: null });
    void loadStudio();
    return null;
  } finally { set({ thinking: false }); }
}

/** Coloca o canto na música por um botão. A conversa registra como se fosse um pedido. */
export async function placeCapture(args: Record<string, unknown>, capture: Capture, asked: string, more: string): Promise<boolean> {
  set({ thinking: true, notice: null });
  try {
    const response = await api.command("add_part", args, capture);
    receive(response);
    note({ asked, sang: true, say: response.say + more, actions: [], failed: false, latencyMs: null, brain: null, question: null });
    await follow(response);
    return true;
  } catch (error) {
    set({ notice: errorText(error) });
    void loadStudio();
    return false;
  } finally { set({ thinking: false }); }
}

/** Depois de criar uma parte, a música toca sozinha: é para ouvir o que entrou. */
async function follow({ transport, actions }: TurnResponse): Promise<void> {
  const created = actions.some((a) => a.ok && (a.tool === "add_part" || a.tool === "replace_part_events"));
  if (transport === "pause") pause();
  else if (transport === "restart") await restart();
  else if (transport === "play" || created) { if (!get().playing) await play(); }
}

/** Só o estúdio toca a música: uma resposta lenta pode chegar com a pessoa já na tela de gravações. */
const inStudio = () => currentRoute() === "estudio";
export async function play(): Promise<void> { if (inStudio()) await studioEngine().play(); }
export function pause(): void { currentEngine()?.pause(); }
export async function restart(): Promise<void> {
  if (!inStudio()) return;
  const engine = studioEngine();
  if (engine.playing) await engine.restart(); else engine.rewind();
}
export function setMetronome(on: boolean): void {
  set({ metronome: on });
  const engine: Engine | null = currentEngine();
  if (engine) engine.metronome = on;
}
export const select = (id: string | null): void => set({ selected: id });
export const dismissNotice = (): void => set({ notice: null });
export const showNotice = (notice: string): void => set({ notice });
