import { useRef } from "react";
import { ask } from "../state/request.ts";
import { useStudio } from "../state/studio.ts";
import { useVoice } from "../state/voice-state.ts";
import { Button } from "../ui/Button.tsx";
import { useFocusHandoff } from "../ui/hooks.ts";
import { Icon } from "../ui/icons.tsx";
import { SINGING_TIP } from "./tips.ts";

const FIRST = "Quero um teclado base tocando assim";
const OTHERS = ["Monta uma bateria de disco pra mim", "Cria uma linha de baixo simples", "Coloca o andamento em 96"];

/** Tela vazia: um primeiro passo, e outros pedidos de exemplo em segundo plano. */
export function EmptyState() {
  const idle = useVoice((s) => (s.step === "idle" || s.step === "measuring") && !s.take && !s.request);
  return idle && <Beginning />;
}

function Beginning() {
  const busy = useStudio((s) => s.thinking || s.status !== "ready");
  const section = useRef<HTMLElement>(null);
  useFocusHandoff(section, () => document.getElementById("cantar"));
  return (
    <section className="comeco" ref={section}>
      <div className="comeco-primeiro">
        <h2>Comece cantando a primeira parte</h2>
        <Button className="grande principal" off={busy} onClick={() => void ask({ text: FIRST })}>
          <Icon name="keys" size={28} /><span><strong>“{FIRST}”</strong><small>Clique aqui, e depois em Cantar.</small></span>
        </Button>
        <p>O teclado toca o que você cantar. {SINGING_TIP.melodia}.</p>
      </div>
      <div className="comeco-outros">
        <p>Não quer cantar agora? Peça pronto:</p>
        <ul>
          {OTHERS.map((text) => <li key={text}><Button className="exemplo" off={busy} onClick={() => void ask({ text })}>“{text}”</Button></li>)}
        </ul>
      </div>
    </section>
  );
}
