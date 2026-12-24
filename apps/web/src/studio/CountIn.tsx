import { useRef } from "react";
import { currentEngine } from "../state/audio.ts";
import { useSettings } from "../state/settings.ts";
import { useVoice } from "../state/voice-state.ts";
import { useFrame } from "../ui/hooks.ts";

/** A tela laranja antes e depois do canto. */
export function CountIn() {
  const step = useVoice((s) => s.step);
  const mode = useSettings((s) => s.singMode);
  const number = useRef<HTMLElement>(null);
  useFrame(() => {
    const beat = currentEngine()?.position()?.beat ?? -4;
    const text = String(Math.min(4, Math.max(1, Math.ceil(-beat))));
    if (number.current && number.current.textContent !== text) number.current.textContent = text;
  });
  const text = step === "opening-song" ? "Abrindo o microfone" : step === "analysing" ? "Ouvindo o que você cantou"
    : mode === "batida" ? "Faça a batida com a boca depois do 1: tum, pá, ts." : "Cante depois do 1, com “da” ou “ta”. Se quiser, peça antes em voz alta: “uma guitarra dedilhando assim”.";
  return <section className="contagem">{step === "counting" && <strong ref={number} aria-hidden="true" />}<p role="status">{text}</p></section>;
}
