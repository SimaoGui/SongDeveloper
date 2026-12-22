import type { DrumId } from "@songdev/core";
import type { DrumProfile } from "@songdev/listen";
import { create } from "zustand";
import { HELPS, type Help, type SingMode } from "../mic/analyse.ts";

const KEY = "songdeveloper.ajustes";
interface Saved {
  latencyMs: number;
  singMode: SingMode;
  strength: number;
  help: Help;
  drumProfile: DrumProfile | null;
  /** Só com fone dá para tocar cliques durante uma gravação de teste: pelas caixas, eles entram no microfone. */
  headphones: boolean;
  /** Tirar o ruído do microfone antes de procurar as notas. */
  denoise: boolean;
  theme: Theme;
}
export type Theme = "claro" | "escuro";
const DEFAULTS: Saved = { latencyMs: 0, singMode: "melodia", strength: 0.75, help: "inteligente", drumProfile: null, headphones: false, denoise: true, theme: "claro" };
export const LATENCY_RANGE = { min: -150, max: 300 } as const;

function load(): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Saved>;
    return {
      latencyMs: Number.isFinite(saved.latencyMs) ? Math.min(LATENCY_RANGE.max, Math.max(LATENCY_RANGE.min, saved.latencyMs!)) : DEFAULTS.latencyMs,
      singMode: saved.singMode === "batida" ? "batida" : "melodia",
      strength: Number.isFinite(saved.strength) ? Math.min(1, Math.max(0, saved.strength!)) : DEFAULTS.strength,
      help: HELPS.find((help) => help === saved.help) ?? DEFAULTS.help,
      headphones: saved.headphones === true,
      denoise: saved.denoise !== false,
      theme: saved.theme === "escuro" ? "escuro" : "claro",
      drumProfile: saved.drumProfile?.version === 1 && Array.isArray(saved.drumProfile.examples) ? saved.drumProfile : null,
    };
  } catch { return DEFAULTS; }
}

export const useSettings = create<Saved>(() => load());
useSettings.subscribe((state) => {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* sem armazenamento, vale só nesta visita */ }
});

/** Troca os exemplos de um som e mantém os dos outros. */
export function saveDrumExamples(drum: DrumId, profile: DrumProfile): void {
  const others = useSettings.getState().drumProfile?.examples.filter((e) => e.drum !== drum) ?? [];
  useSettings.setState({ drumProfile: { version: 1, examples: [...others, ...profile.examples.filter((e) => e.drum === drum)] } });
}
