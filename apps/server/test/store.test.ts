import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { commit, emptySong, undo, type Song } from "@songdev/core";
import { describe, expect, it } from "vitest";
import { SongStore } from "../src/index.ts";
import { bass, breakDisk, call, songWith, sung, temporaryDir } from "./helpers.ts";

const set = (store: SongStore, song: Song) => store.update((h) => ({ history: commit(h, song), result: null }));

describe("música salva", () => {
  it("numera as mudanças, para a tela descartar respostas atrasadas", async () => {
    const dir = await temporaryDir();
    const store = await SongStore.open({ dir });
    const before = store.view().revision;
    await set(store, { ...emptySong(), bpm: 90 });
    expect(store.view().revision).toBe(before + 1);
    await store.update((history) => ({ history, result: null }));
    expect(store.view().revision).toBe(before + 1);
  });

  it("volta igual depois de reiniciar, sem deixar arquivo temporário", async () => {
    const dir = await temporaryDir();
    const song = songWith([call("add_part", { name: "teclado", instrument: "piano", events_from: "captured" }), bass()], emptySong(), sung);
    await set(await SongStore.open({ dir }), song);
    const reopened = await SongStore.open({ dir });
    expect(reopened.view()).toEqual({ song, canUndo: false, canRedo: false, revision: expect.any(Number) });
    expect(await readdir(dir)).toEqual(["song.json"]);
  });

  it("começa vazia quando não há arquivo e só grava depois de uma mudança", async () => {
    const dir = await temporaryDir();
    const store = await SongStore.open({ dir: join(dir, "nova") });
    expect(store.song).toEqual(emptySong());
    expect(await readdir(join(dir, "nova"))).toEqual([]);
  });

  it.each([["JSON quebrado", '{"schema":1,'], ["música inválida", JSON.stringify({ ...emptySong(), bpm: 9000 })]])("separa o arquivo corrompido: %s", async (_, content) => {
    const dir = await temporaryDir();
    await writeFile(join(dir, "song.json"), content);
    const logs: string[] = [];
    const store = await SongStore.open({ dir, log: (m) => logs.push(m) });
    expect(store.song).toEqual(emptySong());
    expect(logs[0]).toContain("corrompido");
    await set(store, { ...emptySong(), bpm: 99 });
    const files = await readdir(dir);
    const aside = files.find((f) => f.includes("corrompida"))!;
    expect(await readFile(join(dir, aside), "utf8")).toBe(content);
    expect(JSON.parse(await readFile(join(dir, "song.json"), "utf8")).bpm).toBe(99);
  });

  it("grava sempre a última versão quando há muitas mudanças juntas", async () => {
    const dir = await temporaryDir();
    const store = await SongStore.open({ dir });
    await Promise.all(Array.from({ length: 30 }, (_, i) => set(store, { ...emptySong(), bpm: 60 + i })));
    expect(store.history.past).toHaveLength(30);
    expect(JSON.parse(await readFile(join(dir, "song.json"), "utf8")).bpm).toBe(89);
  });

  it("se o disco falhar, continua na memória e avisa até conseguir salvar", async () => {
    const dir = await temporaryDir();
    const logs: string[] = [];
    const store = await SongStore.open({ dir, log: (m) => logs.push(m) });
    const fixDisk = await breakDisk(dir);
    expect((await set(store, { ...emptySong(), bpm: 70 })).view).toMatchObject({ song: { bpm: 70 }, canUndo: true, unsaved: true });
    expect(store.view()).toMatchObject({ song: { bpm: 70 }, unsaved: true });
    expect(logs).toHaveLength(1);
    await fixDisk();
    expect((await set(store, { ...emptySong(), bpm: 71 })).view).not.toHaveProperty("unsaved");
    expect(store.view()).not.toHaveProperty("unsaved");
    expect(JSON.parse(await readFile(join(dir, "song.json"), "utf8")).bpm).toBe(71);
  });

  it("desfazer até a versão que está no disco também encerra o aviso", async () => {
    const dir = await temporaryDir();
    const store = await SongStore.open({ dir, log: () => {} });
    await breakDisk(dir);
    await set(store, { ...emptySong(), bpm: 70 });
    const { view } = await store.update((h) => ({ history: undo(h)!, result: null }));
    expect(view).toEqual({ song: emptySong(), canUndo: false, canRedo: true, revision: expect.any(Number) });
  });
});
