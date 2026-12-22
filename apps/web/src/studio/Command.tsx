import { hzToMidi, INSTRUMENT_LABELS, midiToPitch, noteLabel } from "@songdev/core";
import { useEffect, useRef, type ReactNode } from "react";
import { formatHz } from "../mic/pitch-text.ts";
import { moved, useNoteEdit } from "../state/note-edit.ts";
import { togglePanel } from "../state/panel.ts";
import { ask, cancelRequest } from "../state/request.ts";
import { useSettings } from "../state/settings.ts";
import { dismissNotice, useStudio } from "../state/studio.ts";
import { discardTake, placeTake, remeasure } from "../state/take.ts";
import { cancelVoice, finishSinging, finishTalking, startSinging } from "../state/voice.ts";
import { useVoice } from "../state/voice-state.ts";
import type { View } from "../state/view.ts";
import { Button } from "../ui/Button.tsx";
import { useFocusHandoff } from "../ui/hooks.ts";
import { Icon, VoiceIcon } from "../ui/icons.tsx";
import { capital } from "../ui/instruments.ts";
import { laneActions } from "./Lane.tsx";
import { NoteBar } from "./NoteBar.tsx";
import { noteKey } from "./NotePicker.tsx";
import { TalkButton } from "./TalkButton.tsx";
import { TextRequest } from "./TextRequest.tsx";

/** A barra de baixo: falar, cantar, escrever e o que vale para a tela de agora. */
export function Command({ view }: { view: View }) {
  const listening = view === "contagem" || view === "canto";
  return (
    <footer className="comando">
      <Notices />
      {view === "faixas" && <LaneNoteBar />}
      <LastWord view={view} />
      {listening ? <ListenDock /> : view === "conferir" ? <ReviewDock /> : view === "nada" ? <NothingDock /> : <UsualDock />}
    </footer>
  );
}

function Notices() {
  const { notice, unsaved, status } = useStudio();
  return (
    <>
      {unsaved && <div className="aviso" role="alert"><Icon name="warning" /><p>A última mudança não foi salva no disco. Se o servidor fechar agora, ela se perde. Veja se há espaço livre e mude algo na música para salvar de novo.</p></div>}
      {notice && (
        <div className="aviso" role="alert">
          <Icon name="warning" /><p>{notice}</p>
          {/* Com o servidor desligado o aviso fica até ele voltar. */}
          {status !== "unreachable" && <button type="button" className="bt so-ic" aria-label="Fechar aviso" onClick={dismissNotice}><Icon name="close" /></button>}
        </div>
      )}
    </>
  );
}

/** A nota escolhida em uma faixa. */
function LaneNoteBar() {
  const draft = useNoteEdit((s) => s.draft);
  const part = useStudio((s) => s.song.parts.find((p) => p.id === draft?.partId));
  const saved = draft && part?.notes[draft.index];
  if (!draft || !part || !saved) return null;
  const { pitch } = moved(saved, draft.semitones), actions = laneActions(part.id);
  return (
    <div className="flutua nota-barra" style={{ bottom: "calc(100% + 8px)" }} role="group" aria-label="Corrigir a nota" onKeyDown={(e) => { noteKey(e, draft.index, part.notes.length, actions); }}>
      <NoteBar
        pitch={pitch} options={draft.options} only={part.notes.length === 1} actions={actions}
        detail={draft.sungHz ? `você cantou ${noteLabel(midiToPitch(Math.round(hzToMidi(draft.sungHz))))}, ${formatHz(draft.sungHz)} Hz` : capital(part.name)}
      />
    </div>
  );
}

/** Uma linha só: o que está acontecendo ou a última resposta. */
function LastWord({ view }: { view: View }) {
  const { step, locked, request, take } = useVoice();
  const thinking = useStudio((s) => s.thinking);
  const last = useStudio((s) => s.log.at(-1));
  const beat = useSettings((s) => s.singMode === "batida");
  return <div className="ultima" role="status">{content()}</div>;

  function content(): ReactNode {
    if (view === "contagem" || view === "canto") return null;
    if (thinking || step === "sending") return <><span className="onda" aria-hidden="true"><i /><i /><i /></span><span>Pensando</span></>;
    if (step === "opening-speech") return <span>Abrindo o microfone</span>;
    if (step === "talking") {
      return (
        <>
          <span>Pode falar. {!locked ? "Solte" : take ? "Espaço envia." : "Toque de novo"}{!(locked && take) && " para enviar."}</span>
          {take && locked && <button type="button" className="bt pequeno" onClick={() => void finishTalking()}>Enviar</button>}
          <button type="button" className="bt pequeno" onClick={cancelVoice}>Cancelar</button>
        </>
      );
    }
    if (request && !take) {
      return (
        <>
          <span>Agora {beat ? "faça a batida com a boca" : "cante"}{request.text ? `: “${request.text}”` : ", que eu junto com o seu pedido."}</span>
          <button type="button" className="bt pequeno" onClick={cancelRequest}>Cancelar pedido</button>
        </>
      );
    }
    if (!last || take) return null;
    return (
      <button type="button" title="Ver todos os pedidos" onClick={() => togglePanel("pedidos")}>
        <span className="fala quieto">{last.asked ? `“${last.asked}”` : "Você falou"}</span><span>{last.question ?? last.say}</span>
      </button>
    );
  }
}

/** Uma fila de botões. Quando ela sai da tela, o foco passa para a que entrou. */
function Dock({ children }: { children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  useFocusHandoff(row);
  return <div className="comando-linha" ref={row}>{children}</div>;
}

const once = (act: () => void) => (event: { detail: number }) => {
  // O segundo clique de um clique duplo cairia no botão que acabou de aparecer.
  if (event.detail <= 1) act();
};

function UsualDock() {
  const step = useVoice((s) => s.step);
  const off = useStudio((s) => s.thinking || s.status !== "ready");
  const mode = useSettings((s) => s.singMode);
  const busy = step !== "idle";
  return (
    <Dock>
      <TextRequest busy={busy} off={off} />
      <div className="vozes">
        <TalkButton off={off} />
        <SingButton off={off || (busy && step !== "talking")}><VoiceIcon wide />Cantar</SingButton>
      </div>
      <div className="lado">
        <div className="seg modo" role="group" aria-label="O que você vai cantar">
          {(["melodia", "batida"] as const).map((option) => <Button key={option} off={busy && step !== "talking"} aria-pressed={mode === option} onClick={() => useSettings.setState({ singMode: option })}>{option === "melodia" ? "Melodia" : "Batida"}</Button>)}
        </div>
      </div>
    </Dock>
  );
}

const SingButton = ({ off, children }: { off: boolean; children: ReactNode }) => (
  <Button id="cantar" data-principal className="grande voz" off={off} title="Fica melhor com fone" onClick={once(() => { if (useVoice.getState().step === "talking") cancelVoice(); void startSinging(); })}>{children}</Button>
);

function ListenDock() {
  const singing = useVoice((s) => s.step === "singing");
  const cancel = useRef<HTMLButtonElement>(null), done = useRef<HTMLButtonElement>(null);
  // Quem começou pelo teclado termina com a mesma tecla.
  useEffect(() => { if (singing && document.activeElement === cancel.current) done.current?.focus(); }, [singing]);
  return (
    <Dock>
      <span className="so-largo" />
      <div className="vozes">
        <button type="button" ref={cancel} className="grande" data-principal={singing ? undefined : ""} onClick={once(cancelVoice)}>Cancelar</button>
        {singing && <button type="button" ref={done} className="grande preto" data-principal onClick={once(() => void finishSinging())}><Icon name="stop" filled />Pronto</button>}
      </div>
      <span className="so-largo" />
    </Dock>
  );
}

function ReviewDock() {
  const { take, step, request } = useVoice();
  const busy = useStudio((s) => s.thinking) || step !== "idle";
  if (!take) return null;
  const other = take.heard.mode === "melodia" ? "batida" : "melodia";
  return (
    <Dock>
      <div className="lado antes">
        <Button className="bt" off={busy} onClick={once(() => discardTake())}>Descartar</Button>
        <Button className="bt" off={busy} onClick={once(() => void startSinging())}>Cantar de novo</Button>
        <Button className="bt" off={busy} onClick={once(() => void remeasure(other))}>Ouvir como {other}</Button>
      </div>
      <div className="vozes">
        <Button data-principal className="grande preto" off={busy} onClick={once(() => void (request ? ask(request) : placeTake()))}>
          {request ? "Usar neste pedido" : `Colocar como ${INSTRUMENT_LABELS[take.playAs]}`}
        </Button>
      </div>
      <span className="so-largo" />
    </Dock>
  );
}

function NothingDock() {
  const busy = useVoice((s) => s.step !== "idle");
  const thinking = useStudio((s) => s.thinking);
  return (
    <Dock>
      <div className="lado antes"><Button className="bt" off={busy} onClick={once(() => discardTake())}>Descartar</Button></div>
      <div className="vozes"><SingButton off={busy || thinking}>Cantar de novo</SingButton></div>
      <span className="so-largo" />
    </Dock>
  );
}
