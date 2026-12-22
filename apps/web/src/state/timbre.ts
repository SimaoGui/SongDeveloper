import { timbreOf, timbresOf, type Part, type TimbreId } from "@songdev/core";
import { useState } from "react";
import { studioEngine } from "./audio.ts";
import { command } from "./studio.ts";

/** Toca uma nota curta (ou uma batida) com outro timbre, sem mudar a música. */
export const hearTimbre = (partId: string, timbre?: TimbreId): Promise<void> => studioEngine().tryOut(partId, timbre);

/** Os timbres que a parte pode ter, o atual, e a troca, que vale e soa na hora. */
export function useTimbre(part: Part) {
  // A opção muda antes de o servidor responder, para as setas do teclado andarem sem esperar.
  const [wanted, setWanted] = useState<TimbreId | null>(null);

  async function choose(timbre: TimbreId): Promise<void> {
    setWanted(timbre);
    // O navegador só libera o som dentro do clique, e a resposta do servidor vem depois.
    void studioEngine().ctx.resume();
    const changed = await command("set_instrument", { part_id: part.id, timbre });
    setWanted((latest) => (latest === timbre ? null : latest));
    if (changed) await hearTimbre(part.id);
  }

  return { timbre: wanted ?? timbreOf(part), options: timbresOf(part.instrument), choose };
}
