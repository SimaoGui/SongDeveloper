import { useRef } from "react";
import { voiceTrace } from "../mic/trace.ts";
import { useStudio } from "../state/studio.ts";
import { finishTalking, pressTalk, releaseTalk } from "../state/voice.ts";
import { useVoice } from "../state/voice-state.ts";
import { useFrame } from "../ui/hooks.ts";
import { Icon } from "../ui/icons.tsx";

/** Segurar fala e soltar envia; um toque curto liga, e o próximo envia. */
export function TalkButton({ off }: { off: boolean }) {
  const step = useVoice((s) => s.step);
  const keyless = useStudio((s) => s.health?.brain === "offline");
  const talking = step === "talking";
  /** O toque atual é o que encerra a fala, e não o que a começa. */
  const closing = useRef(false);
  const usable = !off && (step === "idle" || talking || step === "opening-speech");
  return (
    <button
      type="button" className="grande falar" data-ligado={talking ? "sim" : undefined} disabled={keyless} aria-disabled={(!usable && !keyless) || undefined}
      title={keyless ? "Precisa da chave do Gemini" : talking ? undefined : "Falar um pedido. Segurar também vale, no botão ou na barra de espaço."}
      onPointerDown={(e) => {
        if (e.button !== 0 || !usable) return;
        closing.current = talking;
        if (talking) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        void pressTalk();
      }}
      onPointerUp={() => { if (!closing.current) releaseTalk(); }}
      onPointerCancel={() => { if (!closing.current) releaseTalk(); }}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        // detail 0 é clique de teclado ou de leitor de tela: liga e desliga, sem segurar.
        const byKeyboard = e.detail === 0;
        if (talking && (closing.current || byKeyboard)) void finishTalking();
        else if (byKeyboard && step === "idle" && usable) { void pressTalk(); releaseTalk(); }
        closing.current = false;
      }}
    >
      {talking ? <Level /> : <Icon name="mic" />}{talking ? "Enviar" : "Falar"}
    </button>
  );
}

/** Cinco barras que sobem com a voz. */
function Level() {
  const bars = useRef<HTMLSpanElement>(null);
  useFrame(() => bars.current?.style.setProperty("--nivel", voiceTrace.level.toFixed(3)));
  return <span className="onda nivel" ref={bars} aria-hidden="true"><i /><i /><i /><i /><i /></span>;
}
