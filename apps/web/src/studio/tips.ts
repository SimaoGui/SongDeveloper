import type { SingMode } from "../mic/analyse.ts";

/** Em vogal aberta, ou com “la”, uma nota emenda na outra e o detector ouve uma só. */
export const SINGING_TIP: Record<SingMode, string> = {
  melodia: "Cante com “da” ou “ta”, uma sílaba por nota",
  batida: "Faça com a boca: “tum”, “pá”, “ts”",
};
