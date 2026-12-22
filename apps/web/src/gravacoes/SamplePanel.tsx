import type { Sample } from "@songdev/phase0";
import { useEffect, useRef, type MouseEvent } from "react";
import { useSettings } from "../state/settings.ts";
import { useFrame } from "../ui/hooks.ts";
import { Icon } from "../ui/icons.tsx";
import {
  cancelRecording, finishRecording, guideEngine, inputLevel, listenReference, saveRecording, startRecording, stopListening, togglePlayback, useRecorder,
} from "./recorder.ts";
import { ReferenceRoll } from "./ReferenceRoll.tsx";
import { isGuided, totalBeats } from "./script.ts";

export function SamplePanel({ sample, again }: { sample: Sample; again: boolean }) {
  const { step, recording, playingBack, heard, problem } = useRecorder();
  const headphones = useSettings((s) => s.headphones);
  const panel = useRef<HTMLElement>(null);
  const count = useRef<HTMLElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const guided = isGuided(sample);
  /** Gravar sem ter ouvido a referência quase sempre sai errado. */
  const listenFirst = guided && !again && !heard.has(sample.id);
  const recordingNow = step === "opening" || step === "counting" || step === "recording";

  // Quem usa o teclado segue com Enter, sem procurar o próximo botão.
  useEffect(() => { main.current?.focus({ preventScroll: true }); }, [step]);

  useFrame(() => {
    const beat = guideEngine()?.position()?.beat ?? 0;
    const style = panel.current?.style;
    style?.setProperty("--agora", String(guided ? Math.max(0, Math.min(1, beat / totalBeats(sample))) : 0));
    style?.setProperty("--nivel", String(Math.min(1, Math.sqrt(inputLevel.value) * 2.2)));
    if (count.current) {
      const text = step === "counting" || step === "listening" ? (beat < 0 ? String(Math.min(4, Math.ceil(-beat))) : "") : "";
      if (count.current.textContent !== text) count.current.textContent = text;
    }
  });

  return (
    <section className="amostra" ref={panel} data-passo={step} aria-label="Gravação atual">
      <header>
        <h2>{sample.kind === "pedido" ? "Leia em voz alta, do seu jeito" : sample.title}</h2>
        {guided && <p className="amostra-bpm">{sample.bpm} BPM</p>}
        {again && <p className="amostra-pronta"><Icon name="check" size={16} />Já gravada</p>}
      </header>

      {guided && <ReferenceRoll sample={sample} />}
      {sample.kind === "calibracao" && (
        <div className="silaba"><strong>{sample.syllable}</strong><p>Faça este som {sample.repetitions} vezes, com um segundo de silêncio entre uma e outra.</p></div>
      )}
      {sample.kind === "pedido" && (
        <div className="frase"><blockquote>{sample.phrase}</blockquote><p>{contextOf(sample)}</p></div>
      )}

      <div className="amostra-estado" role="status">
        <strong ref={count} aria-hidden="true" />
        <span>{
          step === "counting" ? (sample.kind === "batida" ? "Comece a batida depois do 1" : "Comece a cantar depois do 1")
          : step === "recording" ? "Gravando"
          : step === "listening" ? "Ouça a referência"
          : step === "opening" ? "Abrindo o microfone…"
          : step === "saving" ? "Salvando…"
          : step === "review" ? "Ouça como ficou. Se errou, grave de novo."
          : sample.kind === "melodia" ? `${listenFirst ? "Primeiro ouça" : "Agora grave"}. Cante com “da” ou “ta”, uma sílaba por nota.` : sample.kind === "batida" ? `${listenFirst ? "Primeiro ouça" : "Agora grave"}. Faça a batida com a boca.` : "Grave quando quiser."
        }</span>
        {recordingNow && <span className="nivel" aria-hidden="true"><i /></span>}
      </div>
      {problem && <p className="aviso" role="alert"><span>{problem}</span></p>}

      <div className="amostra-acoes">
        {recordingNow ? (
          <>
            {!guided && <button type="button" ref={main} className="grande cantando" disabled={step !== "recording"} onClick={once(finishRecording)}><Icon name="stop" size={24} /><span><strong>Pronto</strong></span></button>}
            <button type="button" className="botao com-texto" ref={guided ? main : undefined} onClick={cancelRecording}>Cancelar</button>
          </>
        ) : step === "review" || step === "saving" ? (
          <>
            <button type="button" ref={main} className="grande principal" disabled={step === "saving"} onClick={once(saveRecording)}><Icon name="check" size={24} /><span><strong>Salvar e seguir</strong></span></button>
            <button type="button" className="botao com-texto" disabled={step === "saving" || !recording} onClick={togglePlayback}><Icon name={playingBack ? "stop" : "play"} />{playingBack ? "Parar" : "Ouvir a gravação"}</button>
            {guided && <button type="button" className="botao com-texto" disabled={step === "saving"} onClick={() => void listenReference(sample)}><Icon name="play" />Ouvir a referência</button>}
            <button type="button" className="botao com-texto" disabled={step === "saving"} onClick={() => void startRecording()}><Icon name="record" />Gravar de novo</button>
          </>
        ) : (
          <>
            {step === "listening"
              ? <button type="button" ref={main} className="grande principal" onClick={stopListening}><Icon name="stop" size={24} /><span><strong>Parar</strong></span></button>
              : listenFirst
                ? <button type="button" ref={main} className="grande principal" onClick={() => void listenReference(sample)}><Icon name="play" size={24} /><span><strong>Ouvir</strong></span></button>
                : <button type="button" ref={main} className="grande principal" onClick={once(startRecording)}><Icon name="record" size={24} /><span><strong>Gravar</strong></span></button>}
            {listenFirst || step === "listening"
              ? <button type="button" className="botao com-texto" onClick={once(startRecording)}><Icon name="record" />Gravar</button>
              : guided && <button type="button" className="botao com-texto" onClick={() => void listenReference(sample)}><Icon name="play" />Ouvir de novo</button>}
            {guided && <label className="marcar"><input type="checkbox" checked={headphones} onChange={(e) => useSettings.setState({ headphones: e.target.checked })} />Estou de fone: tocar cliques enquanto gravo</label>}
          </>
        )}
      </div>
    </section>
  );
}

/** O segundo clique de um clique duplo cairia no botão que acabou de aparecer no lugar. */
const once = (action: () => Promise<void>) => (event: MouseEvent) => { if (event.detail < 2) void action(); };

function contextOf({ fixture, capture }: Extract<Sample, { kind: "pedido" }>): string {
  const place = fixture === "vazia" ? "Imagine o loop ainda vazio" : "Imagine teclado, baixo e bateria já tocando";
  return capture ? `${place}, e que você acabou de ${capture === "melodia" ? "cantar uma melodia" : "fazer uma batida com a boca"}.` : `${place}.`;
}
