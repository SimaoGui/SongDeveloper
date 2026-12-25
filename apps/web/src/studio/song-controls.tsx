import { BPM_RANGE, hasKey } from "@songdev/core";
import { useState } from "react";
import { command, useStudio } from "../state/studio.ts";
import { Icon } from "../ui/icons.tsx";
import { ALL_KEYS, shortKey } from "../ui/instruments.ts";
import { NumberField } from "../ui/NumberField.tsx";
import { downloadLoop } from "./download.ts";

interface Props { disabled?: boolean; className?: string }

/** Os mesmos campos aparecem no topo e, em telas menores, no painel Música. */
export function Tempo({ disabled = false, className = "" }: Props) {
  const bpm = useStudio((s) => s.song.bpm);
  return (
    <label className={`campo ${className}`}>
      <NumberField label="Andamento em batidas por minuto" value={bpm} min={BPM_RANGE.min} max={BPM_RANGE.max} disabled={disabled} onCommit={(next) => command("set_song", { bpm: next })} />
      <span className="quieto" aria-hidden="true">BPM</span>
    </label>
  );
}

export function SongKey({ disabled = false, className = "" }: Props) {
  const song = useStudio((s) => s.song);
  return (
    <label className={`campo ${className}`}>
      <span className="oculto">Tom</span>
      <select
        value={hasKey(song) ? `${song.key.tonic}/${song.key.mode}` : ""} disabled={disabled}
        onChange={(e) => { const [tonic, mode] = e.target.value.split("/"); void command("set_song", { key: { tonic, mode } }); }}
      >
        {!hasKey(song) && <option value="" disabled>Tom a definir</option>}
        {ALL_KEYS.map((key) => <option key={shortKey(key)} value={`${key.tonic}/${key.mode}`}>{shortKey(key)}</option>)}
      </select>
      <Icon name="down" />
    </label>
  );
}

export function useDownload(): { rendering: boolean; download: () => Promise<void> } {
  const [rendering, setRendering] = useState(false);
  const download = async () => { setRendering(true); await downloadLoop(); setRendering(false); };
  return { rendering, download };
}

export const undo = (): void => void command("history", { action: "undo" });
export const redo = (): void => void command("history", { action: "redo" });
export const setBars = (loop_bars: number): void => void command("set_song", { loop_bars });
