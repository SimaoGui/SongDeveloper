import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyCommand, emptySong, isSongCommand, parseCommand, type Capture, type Song, type TurnRequest } from "@songdev/core";
import { onTestFinished } from "vitest";
import type { Brain, BrainDecision, BrainInput, ToolCall } from "../src/index.ts";
import { partIdFor } from "../src/ids.ts";
import { SongStore } from "../src/store.ts";

export const context: TurnRequest["context"] = { playing: false, positionBeat: 0 };

/** Pasta temporária, apagada no fim do teste. */
export async function temporaryDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "songdev-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

export const openStore = async (log: (m: string) => void = () => {}): Promise<SongStore> => SongStore.open({ dir: await temporaryDir(), log });

/** Uma pasta no lugar do arquivo da música: toda gravação falha até chamar a função devolvida. */
export async function breakDisk(dir: string): Promise<() => Promise<void>> {
  const file = join(dir, "song.json");
  await rm(file, { force: true });
  await mkdir(join(file, "ocupado"), { recursive: true });
  return () => rm(file, { recursive: true });
}

type Reply = Partial<BrainDecision> | ((input: BrainInput) => Partial<BrainDecision> | Promise<Partial<BrainDecision>>);
/** Responde na ordem combinada e guarda o que recebeu. */
export function fakeBrain(...replies: Reply[]): Brain & { inputs: BrainInput[] } {
  const inputs: BrainInput[] = [];
  return {
    kind: "helium", model: "falso", inputs,
    async decide(input) {
      inputs.push(input);
      const reply = replies[inputs.length - 1];
      if (!reply) throw new Error("o cérebro falso não esperava esta chamada");
      return { calls: [], ...(typeof reply === "function" ? await reply(input) : reply) };
    },
  };
}

export const call = (tool: string, args: unknown): ToolCall => ({ tool, args });
export const bass = (name = "baixo"): ToolCall => call("add_part", { name, instrument: "bass_electric", events_from: "written", notes: [{ pitch: "A1", startBeat: 0, beats: 1 }] });

export const sung: Capture = {
  notes: [
    { pitch: "A3", startBeat: 0.0312, beats: 0.4871, velocity: 0.7134, sungHz: 219.4137 },
    { pitch: "C4", startBeat: 0.5523, beats: 0.5019, velocity: 0.8021, sungHz: 262.8091 },
    { pitch: "E4", startBeat: 1.0417, beats: 1.2203, velocity: 0.6555, sungHz: 331.0042 },
  ],
  hits: [],
};
export const beatboxed: Capture = { notes: [], hits: [{ drum: "kick", startBeat: 0, velocity: 0.9 }, { drum: "snare", startBeat: 1, velocity: 0.8 }] };

/** Monta uma música aplicando chamadas de verdade. */
export function songWith(calls: ToolCall[], start: Song = emptySong(), capture?: Capture): Song {
  return calls.reduce((song, { tool, args }) => {
    const parsed = parseCommand(tool, args);
    if (!parsed.ok) throw new Error(`${tool}: ${parsed.error}`);
    const { command } = parsed;
    if (!isSongCommand(command)) return song;
    const result = applyCommand(song, command, { capture, newId: () => partIdFor(command.tool === "add_part" ? command.args.name : "", song) });
    if (!result.ok) throw new Error(`${tool}: ${result.error}`);
    return result.song;
  }, start);
}
