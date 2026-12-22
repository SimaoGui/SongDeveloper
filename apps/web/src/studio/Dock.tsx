import { useRef, useState, type FormEvent } from "react";
import { useSettings } from "../state/settings.ts";
import { dismissNotice, useStudio } from "../state/studio.ts";
import { ask, cancelVoice, finishSinging, finishTalking, forgetRequest, pressTalk, releaseTalk, startSinging, useVoice } from "../state/voice.ts";
import { voiceTrace } from "../mic/trace.ts";
import { useFrame } from "../ui/hooks.ts";
import { Icon } from "../ui/icons.tsx";
import { ModeSwitch } from "./ModeSwitch.tsx";

/** Área de comando: falar, cantar ou escrever. */
export function Dock() {
  const { step, locked, take, request } = useVoice();
  const { notice, thinking, status, song, log, unsaved } = useStudio();
  const mode = useSettings((s) => s.singMode);
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const offline = status !== "ready";
  const singing = step === "singing" || step === "counting";
  const last = log.at(-1);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const typed = text.trim();
    if (!typed || thinking) return;
    setText("");
    // Se falhar, a frase volta para a pessoa não precisar escrever de novo.
    if (!(await ask({ text: typed }))) setText((now) => now || typed);
    input.current?.focus();
  }

  return (
    <footer className="comando">
      {unsaved && <p className="aviso" role="alert"><span><strong>A última mudança não foi salva no disco.</strong> Se o servidor fechar agora, ela se perde. Veja se há espaço livre e mude algo na música para salvar de novo.</span></p>}
      {notice && (
        <p className="aviso" role="alert"><span>{notice}</span><button type="button" className="botao pequeno" onClick={dismissNotice} aria-label="Fechar aviso"><Icon name="close" size={18} /></button></p>
      )}
      {/* No celular a conversa fica no fim da página; a última resposta aparece aqui. Quem lê a tela já a ouve na conversa. */}
      {last && !notice && !request && step === "idle" && <p className="ultima" aria-hidden="true" data-falhou={last.failed ? "sim" : undefined}>{thinking ? "Pensando…" : last.question ?? last.say}</p>}
      {request && !take && (
        <p className="esperando" role="status">
          <span>Agora {mode === "batida" ? "faça a batida com a boca" : "cante"}{request.text ? <>: <q>{request.text}</q></> : ", que eu junto com o seu pedido."}</span>
          <button type="button" className="botao com-texto" onClick={forgetRequest}>Deixar para depois</button>
        </p>
      )}
      <div className="comando-linha">
        <TalkButton step={step} locked={locked} disabled={offline || thinking} />
        <div className="cantar" data-chamando={request && !take && step === "idle" ? "sim" : undefined}>
          {singing
            ? <button type="button" className="grande cantando" onClick={() => void finishSinging()}><Icon name={step === "counting" ? "close" : "stop"} size={26} /><span><strong>{step === "counting" ? "Cancelar" : "Pronto"}</strong><small>{step === "counting" ? "entra depois do 1" : "termina e vira nota"}</small></span></button>
            : <button type="button" className="grande principal" disabled={offline || thinking || step !== "idle"} onClick={() => void startSinging()}><Icon name="voice" size={26} /><span><strong>{step === "analysing" ? "Ouvindo…" : "Cantar"}</strong><small>{song.parts.length > 0 ? "melhor com fone" : "um compasso de contagem"}</small></span></button>}
          <ModeSwitch value={mode} onChange={(singMode) => useSettings.setState({ singMode })} disabled={step !== "idle"} />
        </div>
        <form className="escrever" onSubmit={(e) => void submit(e)}>
          <label className="oculto" htmlFor="pedido">Escreva um pedido</label>
          <input id="pedido" ref={input} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} autoComplete="off" enterKeyHint="send" placeholder={take ? "O que é? Ex.: teclado base" : song.parts.length > 0 ? "Ou escreva: deixa o baixo mais escuro" : "Ou escreva o que você quer ouvir"} />
          <button type="submit" className="botao enviar" disabled={!text.trim() || thinking || offline} aria-label="Enviar pedido"><Icon name="send" /></button>
        </form>
      </div>
      {step === "talking" || singing ? <button type="button" className="oculto" onClick={cancelVoice}>Cancelar gravação</button> : null}
    </footer>
  );
}

function TalkButton({ step, locked, disabled }: { step: string; locked: boolean; disabled: boolean }) {
  const talking = step === "talking";
  /** O toque atual é o que encerra a fala, e não o que a começa. */
  const closing = useRef(false);
  const level = useRef<HTMLElement>(null);
  useFrame(() => { level.current?.style.setProperty("--nivel", voiceTrace.level.toFixed(3)); });
  const hint = step === "opening-speech" ? "abrindo o microfone…" : !talking ? <>segure<span className="so-teclado">, ou segure Espaço</span></> : locked ? "clique para enviar" : "solte para enviar";
  return (
    <button
      type="button" className="grande falar" aria-pressed={talking} disabled={disabled || !(step === "idle" || talking || step === "opening-speech")}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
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
        else if (byKeyboard && step === "idle") { void pressTalk(); releaseTalk(); }
        closing.current = false;
      }}
    >
      <Icon name="mic" size={26} />
      <span><strong>{talking ? "Ouvindo" : "Falar"}</strong><small>{hint}</small></span>
      {talking && <i ref={level} className="falar-nivel" aria-hidden="true" />}
    </button>
  );
}
