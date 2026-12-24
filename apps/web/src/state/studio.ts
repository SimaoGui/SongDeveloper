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

interface StudioState extends SongView {
  status: "loading" | "ready" | "unreachable";
  health: Health | null;
  log: LogEntry[];
  thinking: boolean;
  playing: boolean;
  metronome: boolean;
  waiting: ReadonlySet<string>;
  /** Seção em que a barra de tocar está. */
  section: string | null;
  /** Seção que se repete. Nula, a música toca inteira. */
  repeating: string | null;
  notice: string | null;
  selected: string | null;
}

export const useStudio = create<StudioState>(() => ({
  song: emptySong(), revision: 0, canUndo: false, canRedo: false, status: "loading", health: null, log: [], thinking: false,
  playing: false, metronome: false, waiting: new Set(), section: null, repeating: null, notice: null, selected: null,
}));
const set = useStudio.setState;
const get = useStudio.getState;

whenEngineStarts((engine) => {
  engine.setSong(get().song);
  engine.metronome = get().metronome;
  engine.subscribe(() => set({ playing: engine.playing, waiting: engine.pending, repeating: engine.only }));
});

/**
 * O servidor é o dono da música: o que ele devolve substitui o que está na tela.
 * Uma resposta lenta pode chegar depois de outra mais nova; pela revisão ela é reconhecida e deixada de lado.
 */
export function receive({ song, revision, canUndo, canRedo, unsaved }: SongView): void {
  if (revision < get().revision) return;
  const selected = song.parts.some((p) => p.id === get().selected) ? get().selected : null;
  set({ song, revision, canUndo, canRedo, selected, unsaved });
  currentEngine()?.setSong(song);
}

const RETRY_MS = 2500;
let retry: ReturnType<typeof setTimeout> | undefined;

/** Busca a música e o estado do servidor. Com ele fora do ar, continua tentando, e avisa só na primeira vez. */
export async function loadStudio(): Promise<void> {
  clearTimeout(retry);
  try {
    const [view, health] = await Promise.all([api.song(), api.health()]);
    receive(view);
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
/** Botões e controles. Um de cada vez, na ordem em que foram usados. Uma função monta o pedido na vez dele, com a música que o anterior deixou. */
export const command = (tool: ToolName, args: Record<string, unknown> | (() => Record<string, unknown>)): Promise<boolean> => inOrder(() => api.command(tool, typeof args === "function" ? args() : args));
function inOrder(change: () => Promise<SongView>): Promise<boolean> {
  const run = commands.then(async () => {
    try {
      receive(await change());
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
/** Troca a música da tela por outra, parada no começo. */
export async function openSong(song: Song, asked: string): Promise<void> {
  if (!(await inOrder(() => api.open(song)))) return;
  if (get().playing) pause();
  // A seção que se repetia era da outra música.
  await repeatSection(null);
  await restart();
  const { length } = song.parts;
  note({ asked, sang: false, say: `Abri a música, com ${length === 1 ? "uma parte" : `${length} partes`}. Para voltar à que estava aqui, use Desfazer.`, actions: [], question: null, failed: false, latencyMs: null, brain: null });
}
/** Espera os comandos já enviados. */
export const commandsDone = (): Promise<unknown> => commands;

let entries = 0;
const note = (entry: Omit<LogEntry, "id">) => set({ log: [...get().log, { ...entry, id: ++entries }].slice(-40) });

export interface Ask { text?: string | undefined; audio?: TurnRequest["audio"] }

/** Envia um pedido em texto ou fala, com o canto se houver. `received` roda antes de a música tocar. Devolve null em caso de erro. */
export async function askTurn(ask: Ask, capture?: Capture, received?: (response: TurnResponse) => void): Promise<TurnResponse | null> {
  const engine = currentEngine();
  const { selected, song, section, repeating } = get();
  set({ thinking: true });
  dismissNotice();
  const base = { asked: ask.text ?? null, sang: capture !== undefined };
  try {
    const response = await api.turn({
      ...(ask.text ? { text: ask.text } : {}), ...(ask.audio ? { audio: ask.audio } : {}), ...(capture ? { capture } : {}),
      context: { playing: get().playing, positionBeat: Math.max(0, engine?.position()?.beat ?? 0), ...(selected ? { selectedPartId: selected } : {}), ...(song.sections && section ? { sectionId: section, repeating: repeating !== null } : {}) },
    });
    receive(response);
    note({
      ...base, say: response.say, actions: response.actions, failed: false, latencyMs: response.latencyMs, brain: response.brain,
      question: response.question && response.question !== response.say ? response.question : null,
    });
    received?.(response);
    await follow(response);
    return response;
  } catch (error) {
    note({ ...base, say: errorText(error), actions: [], question: null, failed: true, latencyMs: null, brain: null });
    void loadStudio();
    return null;
  } finally { set({ thinking: false }); }
}

/** Coloca o canto na música por um botão. A conversa registra como se fosse um pedido. `received` roda antes de a música tocar. */
export async function placeCapture(args: Record<string, unknown>, capture: Capture, asked: string, more: string, received: () => void): Promise<void> {
  set({ thinking: true });
  dismissNotice();
  try {
    const response = await api.command("add_part", args, capture);
    receive(response);
    note({ asked, sang: true, say: response.say + more, actions: [], failed: false, latencyMs: null, brain: null, question: null });
    received();
    await follow(response);
  } catch (error) {
    set({ notice: errorText(error) });
    void loadStudio();
  } finally { set({ thinking: false }); }
}

/** Depois de criar uma parte, a música toca sozinha: é para ouvir o que entrou. */
async function follow({ transport, actions, section, repeat, song }: TurnResponse): Promise<void> {
  if (section !== undefined || repeat !== undefined) await toSection(section ?? get().section, repeat);
  const created = actions.findLast((a) => a.ok && (a.tool === "add_part" || a.tool === "replace_part_events"));
  if (created && !transport && section === undefined && !get().playing) {
    // Uma parte só do refrão se ouve no refrão, e não depois da música inteira até lá.
    const partId = created.tool === "add_part" ? song.parts.at(-1)?.id : (created.args as { part_id?: string }).part_id;
    const plays = song.sections?.filter((s) => partId !== undefined && !s.silent.includes(partId)) ?? [];
    if (plays.length > 0 && !plays.some((s) => s.id === get().section)) await visit(plays[0]!.id);
  }
  if (transport === "pause") pause();
  else if (transport === "restart") {
    if (section === undefined) await restart();
    // Voltar ao começo com a música parada só leva a barra; pedir a música inteira, ou a partir de uma seção, é para ouvir.
    if ((section !== undefined || repeat !== undefined) && !get().playing) await play();
  } else if (transport === "play" || created) { if (!get().playing) await play(); }
}

/** Só o estúdio toca a música: uma resposta lenta pode chegar com a pessoa já na tela de gravações. */
const inStudio = () => currentRoute() === "estudio";
export async function play(): Promise<void> { if (inStudio()) await studioEngine().play(); }
/** Leva a barra para uma volta da seção. Com uma seção se repetindo, a escolhida passa a ser ela. */
export async function visit(section: string, nth = 0): Promise<void> { if (inStudio()) await studioEngine().goTo({ section, nth, start: 0 }); }
/** Repete uma seção; nula, a música volta a tocar inteira. Não começa a tocar sozinha. */
export async function repeatSection(id: string | null): Promise<void> { if (inStudio()) await studioEngine().repeat(id); }
/** Vai para o começo de uma seção. `repeat` liga ou desliga a repetição; sem ele, ela fica como está. */
export async function toSection(id: string | null, repeat?: boolean): Promise<void> {
  if (!inStudio() || !get().song.sections) return;
  const engine = studioEngine();
  if (repeat === false) await repeatSection(null);
  if (id !== null && (repeat !== true || engine.only === id)) await visit(id);
  if (id !== null && repeat) await repeatSection(id);
}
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
/** O aviso de servidor desligado só sai quando ele volta. */
export function dismissNotice(): void { if (get().status !== "unreachable") set({ notice: null }); }
export const showNotice = (notice: string): void => set({ notice });
