import { useRef } from "react";
import { useStudio } from "../state/studio.ts";
import { startSinging } from "../state/voice.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { Lane } from "./Lane.tsx";
import { Ruler } from "./Ruler.tsx";

/** As partes da música, uma por linha, sobre a mesma régua. */
export function Lanes() {
  const { parts, loopBars } = useStudio((s) => s.song);
  const off = useStudio((s) => s.thinking || s.status !== "ready");
  const area = useRef<HTMLElement>(null);
  return (
    <section className="linha-do-tempo" ref={area} aria-label="Partes da música" style={{ "--compassos": loopBars }}>
      <h1 className="oculto">Estúdio</h1>
      <Ruler area={area} />
      <ul className="faixas">{parts.map((part) => <Lane key={part.id} part={part} />)}</ul>
      <div className="proxima"><Button off={off} onClick={() => void startSinging()}><Icon name="plus" />Cantarole a próxima parte ou peça com a voz</Button></div>
    </section>
  );
}
