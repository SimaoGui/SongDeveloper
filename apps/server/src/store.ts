import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { emptySong, hasSections, PROJECT, SongSchema, startHistory, type Song, type SongHistory, type SongView } from "@songdev/core";
import { describeError, type Log } from "./errors.ts";

export interface StoreOptions { dir: string; log?: Log }

/** Dono da música: histórico em memória e a versão atual em song.json. */
export class SongStore {
  /** Ids prometidos a pedidos que ainda estão em andamento. */
  readonly reservedIds = new Set<string>();
  #history: SongHistory;
  #file: string;
  #log: Log;
  #saving: Promise<void> = Promise.resolve();
  #saved: Song;
  /** O disco falhou e a versão atual só existe na memória. */
  #unsaved = false;
  /** Começa no relógio para continuar crescendo depois de reiniciar o servidor. */
  #revision = Date.now();

  private constructor(song: Song, file: string, log: Log) {
    this.#history = startHistory(song);
    this.#saved = song;
    this.#file = file;
    this.#log = log;
  }

  static async open({ dir, log = console.error }: StoreOptions): Promise<SongStore> {
    await mkdir(dir, { recursive: true });
    const file = join(dir, "song.json");
    return new SongStore(await load(file, log), file, log);
  }

  get history(): SongHistory { return this.#history; }
  get song(): Song { return this.#history.present; }
  view(): SongView {
    const { past, present, future } = this.#history;
    return { song: present, canUndo: past.length > 0, canRedo: future.length > 0, revision: this.#revision, ...(this.#unsaved && { unsaved: true }) };
  }

  /**
   * Muda o histórico de uma vez só. `change` é síncrona de propósito: nada entra entre ler
   * a música atual e guardar a nova, então dois pedidos simultâneos não se sobrescrevem.
   */
  async update<T>(change: (history: SongHistory) => { history: SongHistory; result: T }): Promise<{ result: T; view: SongView }> {
    const { history, result } = change(this.#history);
    if (history !== this.#history) this.#revision++;
    this.#history = history;
    // A resposta mostra esta mudança, mesmo que outra entre enquanto o disco grava.
    const { unsaved: _, ...view } = this.view();
    await this.flush();
    return { result, view: { ...view, ...(this.#unsaved && { unsaved: true }) } };
  }

  /** Espera a versão mais recente chegar ao disco. */
  flush(): Promise<void> {
    this.#saving = this.#saving.then(async () => {
      const song = this.#history.present;
      try {
        if (song !== this.#saved) await writeAtomic(this.#file, JSON.stringify(song, null, 2));
        this.#saved = song;
        this.#unsaved = false;
      } catch (error) {
        this.#unsaved = true;
        // A música continua certa na memória; a próxima mudança tenta salvar de novo.
        this.#log(`Não consegui salvar a música em ${this.#file}. ${describeError(error)}`);
      }
    });
    return this.#saving;
  }
}

async function load(file: string, log: Log): Promise<Song> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptySong();
    throw error;
  }
  let saved: unknown, song: Song;
  try {
    saved = JSON.parse(text);
    song = SongSchema.parse(saved);
  } catch {
    const aside = file.replace(/\.json$/, `.corrompida-${Date.now()}.json`);
    await rename(file, aside);
    log(`O arquivo da música estava corrompido. Guardei uma cópia em ${aside} e comecei uma música nova.`);
    return emptySong();
  }
  if (hasSections(saved)) {
    // Primeiro a cópia: a música atual fica só com o loop, e a próxima mudança apagaria a divisão.
    const aside = file.replace(/\.json$/, `.com-secoes-${Date.now()}${PROJECT.extension}`);
    await writeAtomic(aside, JSON.stringify({ app: PROJECT.app, song: saved }));
    await writeAtomic(file, JSON.stringify(song, null, 2));
    log(`A música tinha seções, e esta versão toca um loop só. Guardei a música com as seções em ${aside} e abri o loop dela.`);
  }
  return song;
}

/** Escreve ao lado e renomeia: quem lê nunca encontra um arquivo pela metade. */
export async function writeAtomic(file: string, data: string | Uint8Array): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    // A pasta pode ter sido apagada com o servidor aberto.
    await mkdir(dirname(file), { recursive: true });
    const handle = await open(temporary, "w");
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}
