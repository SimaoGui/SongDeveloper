import { emptySong, type ActionResult, type BrainKind, type Capture, type Health, type Song, type SongView, type ToolName, type TurnRequest, type TurnResponse } from "@songdev/core";
import { create } from "zustand";
import { api, errorText } from "../api/client.ts";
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
  song: emptySong(), canUndo: false, canRedo: false, status: "loading", health: null, log: [], thinking: false,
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

/** O servidor é o dono da música: o que ele devolve substitui o que está na tela. */
function receive({ song, canUndo, canRedo, unsaved }: SongView): void {
  const before = eventsOf(get().song);
  const changed = [...eventsOf(song)].filter(([id, events]) => before.get(id) !== events).map(([id]) => id);
  const landed = changed.length > 0 ? new Map([...get().landed, ...changed.map((id) => [id, Date.now()] as const)]) : get().landed;
  const selected = song.parts.some((p) => p.id === get().selected) ? get().selected : null;
  set({ song, canUndo, canRedo, landed, selected, unsaved });
  currentEngine()?.setSong(song);
}

const RETRY_MS = 2500;
let retry: ReturnType<typeof setTimeout> | undefined;

/** Busca a música. Se o servidor ainda não subiu, continua tentando, e avisa só na primeira vez. */
export async function loadStudio(): Promise<void> {
  clearTimeout(retry);
  try {
    const [view, health] = await Promise.all([api.song(), api.health()]);
    set({ song: view.song, canUndo: view.canUndo, canRedo: view.canRedo, unsaved: view.unsaved, health, status: "ready", notice: null });
    currentEngine()?.setSong(view.song);
  } catch (error) {
    if (get().status !== "unreachable") set({ status: "unreachable", notice: errorText(error) });
    retry = setTimeout(() => void loadStudio(), RETRY_MS);
  }
}

let commands: Promise<unknown> = Promise.resolve();
/** Botões e controles. Um de cada vez, na ordem em que foram usados. */
export function command(tool: ToolName, args: Record<string, unknown>): Promise<boolean> {
  const run = commands.then(async () => {
    try {
      receive(await api.command(tool, args));
      set({ notice: null });
      return true;
    } catch (error) { set({ notice: errorText(error) }); return false; }
  });
  commands = run;
  return run;
}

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
    return null;
  } finally { set({ thinking: false }); }
}

/** Depois de criar uma parte, a música toca sozinha: é para ouvir o que entrou. */
async function follow({ transport, actions }: TurnResponse): Promise<void> {
  const created = actions.some((a) => a.ok && (a.tool === "add_part" || a.tool === "replace_part_events"));
  if (transport === "pause") pause();
  else if (transport === "restart") await restart();
  else if (transport === "play" || created) { if (!get().playing) await play(); }
}

export async function play(): Promise<void> { await studioEngine().play(); }
export function pause(): void { currentEngine()?.pause(); }
export async function restart(): Promise<void> {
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
