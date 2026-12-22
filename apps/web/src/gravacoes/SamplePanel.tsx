import type { Sample } from "@songdev/phase0";
import { useEffect, useRef } from "react";
import { useFrame } from "../ui/hooks.ts";
import { Icon } from "../ui/icons.tsx";
import {
  cancelRecording, finishRecording, guideEngine, inputLevel, listenReference, saveRecording, startRecording, stopListening, togglePlayback, useRecorder,
} from "./recorder.ts";
import { ReferenceRoll } from "./ReferenceRoll.tsx";
import { isGuided, totalBeats } from "./script.ts";

export function SamplePanel({ sample, again }: { sample: Sample; again: boolean }) {
  const { step, recording, playingBack, clicks, problem } = useRecorder();
  const panel = useRef<HTMLElement>(null);
  const count = useRef<HTMLElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const guided = isGuided(sample);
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
          : sample.kind === "melodia" ? "Ouça, depois cante com “lá” ou “tá”." : sample.kind === "batida" ? "Ouça, depois faça com a boca." : "Grave quando quiser."
        }</span>
        {recordingNow && <span className="nivel" aria-hidden="true"><i /></span>}
      </div>
      {problem && <p className="aviso" role="alert"><span>{problem}</span></p>}

      <div className="amostra-acoes">
        {recordingNow ? (
          <>
            {!guided && <button type="button" ref={main} className="grande cantando" disabled={step !== "recording"} onClick={() => void finishRecording()}><Icon name="stop" size={24} /><span><strong>Pronto</strong></span></button>}
            <button type="button" className="botao com-texto" ref={guided ? main : undefined} onClick={cancelRecording}>Cancelar</button>
          </>
        ) : step === "review" || step === "saving" ? (
          <>
            <button type="button" ref={main} className="grande principal" disabled={step === "saving"} onClick={() => void saveRecording()}><Icon name="check" size={24} /><span><strong>Salvar e seguir</strong></span></button>
            <button type="button" className="botao com-texto" disabled={step === "saving" || !recording} onClick={togglePlayback}><Icon name={playingBack ? "stop" : "play"} />{playingBack ? "Parar" : "Ouvir a gravação"}</button>
            {guided && <button type="button" className="botao com-texto" disabled={step === "saving"} onClick={() => void listenReference(sample)}><Icon name="play" />Ouvir a referência</button>}
            <button type="button" className="botao com-texto" disabled={step === "saving"} onClick={() => void startRecording()}><Icon name="record" />Gravar de novo</button>
          </>
        ) : (
          <>
            <button type="button" ref={main} className="grande principal" onClick={() => void startRecording()}><Icon name="record" size={24} /><span><strong>Gravar</strong></span></button>
            {guided && (step === "listening"
              ? <button type="button" className="botao com-texto" onClick={stopListening}><Icon name="stop" />Parar</button>
              : <button type="button" className="botao com-texto" onClick={() => void listenReference(sample)}><Icon name="play" />Ouvir</button>)}
            {guided && <label className="marcar"><input type="checkbox" checked={clicks} onChange={(e) => useRecorder.setState({ clicks: e.target.checked })} />Cliques enquanto gravo (só com fone)</label>}
          </>
        )}
      </div>
    </section>
  );
}

function contextOf({ fixture, capture }: Extract<Sample, { kind: "pedido" }>): string {
  const place = fixture === "vazia" ? "Imagine o loop ainda vazio" : "Imagine teclado, baixo e bateria já tocando";
  return capture ? `${place}, e que você acabou de ${capture === "melodia" ? "cantar uma melodia" : "fazer uma batida com a boca"}.` : `${place}.`;
}
