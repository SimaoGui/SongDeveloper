import { useEffect, useRef, useState, type FormEvent } from "react";
import { voiceTrace } from "../mic/trace.ts";
import { ask, cancelRequest } from "../state/request.ts";
import { useSettings } from "../state/settings.ts";
import { dismissNotice, useStudio } from "../state/studio.ts";
import { cancelVoice, finishSinging, finishTalking, pressTalk, releaseTalk, startSinging } from "../state/voice.ts";
import { isRecording, useVoice, type MicStep } from "../state/voice-state.ts";
import { Button } from "../ui/Button.tsx";
import { useFrame } from "../ui/hooks.ts";
import { Icon } from "../ui/icons.tsx";
import { ModeSwitch } from "./ModeSwitch.tsx";
import { SINGING_TIP } from "./tips.ts";

/** Área de comando: falar, cantar ou escrever. */
export function Dock() {
  const { step, locked, take, request } = useVoice();
  const { thinking, status, health } = useStudio();
  const mode = useSettings((s) => s.singMode);
  const off = status !== "ready" || thinking;
  // Durante a contagem, o próprio botão grande cancela.
  const cancel = (isRecording(step) && step !== "counting") || step === "analysing" ? <Button className="botao com-texto cancelar" onClick={cancelVoice}><Icon name="close" size={18} />Cancelar</Button> : null;

  return (
    <footer className="comando">
      <Messages />
      <div className="comando-linha">
        <TalkButton step={step} locked={locked} off={off} keyless={health?.brain === "offline"} />
        {step === "talking" && cancel}
        <div className="cantar" data-chamando={request && !take && step === "idle" ? "sim" : undefined}>
          <SingButton step={step} off={off} />
          {step !== "talking" && cancel ? cancel : <ModeSwitch value={mode} onChange={(singMode) => useSettings.setState({ singMode })} disabled={step !== "idle"} />}
        </div>
        <TextRequest busy={step !== "idle"} off={off} asksName={take !== null} />
      </div>
    </footer>
  );
}

/** Avisos, a última resposta e o pedido que espera o canto. */
function Messages() {
  const { step, take, request } = useVoice();
  const { notice, thinking, log, unsaved } = useStudio();
  const mode = useSettings((s) => s.singMode);
  const last = log.at(-1);
  return (
    <>
      {unsaved && <p className="aviso" role="alert"><span><strong>A última mudança não foi salva no disco.</strong> Se o servidor fechar agora, ela se perde. Veja se há espaço livre e mude algo na música para salvar de novo.</span></p>}
      {notice && (
        <p className="aviso" role="alert"><span>{notice}</span><button type="button" className="botao pequeno" onClick={dismissNotice} aria-label="Fechar aviso"><Icon name="close" size={18} /></button></p>
      )}
      {/* No celular a conversa fica no fim da página; a última resposta aparece aqui. Quem lê a tela já a ouve na conversa. */}
      {last && !notice && !request && step === "idle" && <p className="ultima" aria-hidden="true" data-falhou={last.failed ? "sim" : undefined}>{thinking ? "Pensando…" : last.question ?? last.say}</p>}
      {request && !take && (
        <p className="esperando" role="status">
          <span>Agora {mode === "batida" ? "faça a batida com a boca" : "cante"}{request.text ? <>: <q>{request.text}</q></> : ", que eu junto com o seu pedido."}</span>
          <button type="button" className="botao com-texto" onClick={cancelRequest}>Cancelar pedido</button>
        </p>
      )}
    </>
  );
}

function SingButton({ step, off }: { step: MicStep; off: boolean }) {
  const mode = useSettings((s) => s.singMode);
  const counting = step === "counting", singing = step === "singing";
  const title = counting ? "Cancelar" : singing ? "Pronto" : step === "analysing" ? "Ouvindo…" : "Cantar";
  const hint = counting ? "entra depois do 1" : singing ? "termina e vira nota" : mode === "melodia" ? <>com “da” ou “ta”<span className="so-largo"> em cada nota</span></> : "tum, pá, ts com a boca";
  return (
    <Button
      id="cantar" className={`grande ${counting || singing ? "cantando" : "principal"}`} off={!counting && !singing && (off || step !== "idle")} title={counting || singing ? undefined : `${SINGING_TIP[mode]}. Fica melhor com fone.`}
      onClick={(event) => {
        // O segundo clique de um clique duplo cairia no Cancelar que acabou de aparecer.
        if (event.detail > 1) return;
        void (counting || singing ? finishSinging() : startSinging());
      }}
    >
      <Icon name={counting ? "close" : singing ? "stop" : "voice"} size={26} /><span><strong>{title}</strong><small>{hint}</small></span>
    </Button>
  );
}

function TextRequest({ busy, off, asksName }: { busy: boolean; off: boolean; asksName: boolean }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const hasParts = useStudio((s) => s.song.parts.length > 0);
  const thinking = useStudio((s) => s.thinking);
  /** Enter enquanto o pedido anterior ainda está sendo feito: este vai logo depois, sem precisar de outro Enter. */
  const [queued, setQueued] = useState(false);
  useEffect(() => {
    if (!queued || thinking) return;
    setQueued(false);
    void send();
  });

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (thinking && !busy && text.trim()) setQueued(true); else void send();
  }
  async function send(): Promise<void> {
    const typed = text.trim();
    if (!typed || off || busy) return;
    setText("");
    // Se falhar, a frase volta para a pessoa não precisar escrever de novo.
    if (!(await ask({ text: typed }))) setText((now) => now || typed);
    // No toque, o teclado da tela taparia o que acabou de mudar.
    else if (matchMedia("(pointer: coarse)").matches) input.current?.blur();
  }

  return (
    <form className="escrever" onSubmit={submit}>
      <label className="oculto" htmlFor="pedido">Escreva um pedido</label>
      <input
        id="pedido" ref={input} value={text} readOnly={busy} onChange={(e) => { setText(e.target.value); setQueued(false); }} maxLength={2000} autoComplete="off" enterKeyHint="send"
        placeholder={busy ? "Termine para escrever" : asksName ? "O que é? Ex.: teclado base" : hasParts ? "Ou escreva: deixa o baixo mais escuro" : "Ou escreva o que você quer ouvir"}
      />
      <span className="oculto" role="status">{queued && "Este pedido vai assim que o atual terminar."}</span>
      <button
        type="submit" className="botao enviar" data-fila={queued ? "sim" : undefined} title={queued ? "Vai assim que o pedido atual terminar" : undefined}
        aria-disabled={!text.trim() || (off && !thinking) || busy || undefined} aria-label="Enviar pedido"
      ><Icon name="send" /></button>
    </form>
  );
}

function TalkButton({ step, locked, off, keyless }: { step: MicStep; locked: boolean; off: boolean; keyless: boolean }) {
  const talking = step === "talking";
  /** O toque atual é o que encerra a fala, e não o que a começa. */
  const closing = useRef(false);
  const level = useRef<HTMLElement>(null);
  useFrame(() => { level.current?.style.setProperty("--nivel", voiceTrace.level.toFixed(3)); });
  const hint = keyless ? "precisa da chave do Gemini" : step === "opening-speech" ? "abrindo o microfone…" : !talking ? <>segure<span className="so-teclado">, ou segure Espaço</span></> : locked ? "clique para enviar" : "solte para enviar";
  const usable = !off && (step === "idle" || talking || step === "opening-speech");
  return (
    <button
      type="button" className="grande falar" aria-pressed={talking} aria-disabled={!usable || keyless || undefined}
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
      <Icon name="mic" size={26} />
      <span><strong>{talking ? "Ouvindo" : "Falar"}</strong><small>{hint}</small></span>
      {talking && <i ref={level} className="falar-nivel" aria-hidden="true" />}
    </button>
  );
}
