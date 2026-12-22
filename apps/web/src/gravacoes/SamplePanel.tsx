import type { Sample } from "@songdev/phase0";
import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { useSettings } from "../state/settings.ts";
import { Switch } from "../studio/Switch.tsx";
import { Button } from "../ui/Button.tsx";
import { useFrame } from "../ui/hooks.ts";
import { Icon, type IconName } from "../ui/icons.tsx";
import {
  cancelRecording, finishRecording, guideEngine, inputLevel, listenReference, saveRecording, startRecording, stopListening, togglePlayback, useRecorder,
} from "./recorder.ts";
import { ReferenceRoll } from "./ReferenceRoll.tsx";
import { isGuided, totalBeats } from "./script.ts";

/** O botão grande, que muda a cada passo, e os outros ao lado dele. */
interface Actions { main: { name: string; icon?: IconName; look: "preto" | "voz"; act: () => void; off?: boolean | undefined }; others: { name: string; act: () => void; off?: boolean }[] }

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

  // Quem usa o teclado segue com Enter, sem procurar o próximo botão. Ao abrir a página, o foco fica onde está.
  useEffect(() => { if (navigator.userActivation.hasBeenActive) main.current?.focus({ preventScroll: true }); }, [step]);
  // No celular, a lista fica embaixo do que ela troca.
  useEffect(() => { if (navigator.userActivation.hasBeenActive) panel.current?.scrollIntoView({ block: "nearest" }); }, []);

  useFrame(() => {
    const beat = guideEngine()?.position()?.beat ?? 0;
    const style = panel.current?.style;
    style?.setProperty("--agora", String(guided ? Math.max(0, Math.min(1, beat / totalBeats(sample))) : 0));
    style?.setProperty("--nivel", String(Math.min(1, Math.sqrt(inputLevel.value) * 2.2)));
    if (count.current) {
      const text = (step === "counting" || step === "listening") && beat < 0 ? String(Math.min(4, Math.ceil(-beat))) : "";
      if (count.current.textContent !== text) count.current.textContent = text;
    }
  });

  const { main: big, others } = actions();
  return (
    <section className="gravar-atual" ref={panel} data-passo={step} aria-label="Gravação atual">
      <div className="conferir-topo">
        <h2>{sample.kind === "pedido" ? "Leia em voz alta, do seu jeito" : sample.title}</h2>
        <span className="quieto num gravar-topo">{again && <span className="gravar-topo"><Icon name="check" />Já gravada</span>}{guided && `${sample.bpm} BPM`}</span>
      </div>
      {guided ? <div className="rolagem"><ReferenceRoll sample={sample} moving={step === "recording" || step === "listening"} /></div> : <Script sample={sample} />}
      <p className="gravar-dica" role="status">
        <strong ref={count} aria-hidden="true" />{hint()}
        {recordingNow && <span className="onda nivel" aria-hidden="true"><i /><i /><i /><i /><i /></span>}
      </p>
      {problem && <div className="aviso" role="alert"><Icon name="warning" /><p>{problem}</p></div>}
      <div className="gravar-acoes">
        <Button ref={main} className={`grande ${big.look}`} off={big.off} onClick={once(big.act)}>{big.icon && <Icon name={big.icon} filled={big.icon !== "check"} />}{big.name}</Button>
        {others.map(({ name, act, off }) => <Button key={name} className="bt" off={off} onClick={once(act)}>{name}</Button>)}
        {guided && step === "ready" && <Switch plain on={headphones} onChange={(on) => useSettings.setState({ headphones: on })}>Estou de fone: tocar cliques enquanto gravo</Switch>}
      </div>
    </section>
  );

  function hint(): string {
    const beat = sample.kind === "batida";
    switch (step) {
      case "opening": return "Abrindo o microfone";
      case "counting": return beat ? "Comece a batida depois do 1" : "Comece a cantar depois do 1";
      case "recording": return !guided ? "Gravando" : beat ? "Gravando. Faça a batida junto com a linha." : "Gravando. Cante junto com a linha.";
      case "listening": return "Ouça a referência.";
      case "saving": return "Salvando";
      case "review": return "Ouça como ficou. Se errou, grave de novo.";
      default: 
        if (!guided) return "Grave quando quiser.";
        return listenFirst
          ? `Primeiro ouça. Depois ${beat ? "faça igual, com a boca" : "cante igual, com “da” ou “ta”"}.`
          : `Agora grave. Comece ${beat ? "a batida" : "a cantar"} depois da contagem.`;
    }
  }

  function actions(): Actions {
    const record = () => void startRecording(), listen = () => void (guided && listenReference(sample)), saving = step === "saving";
    // A gravação guiada também termina sozinha, no fim da referência.
    if (recordingNow) return { main: { name: "Pronto", icon: "stop", look: "preto", act: () => void finishRecording(), off: step !== "recording" }, others: [{ name: "Cancelar", act: cancelRecording }] };
    if (step === "review" || saving) return {
      main: { name: "Salvar e seguir", icon: "check", look: "preto", act: () => void saveRecording(), off: saving },
      others: [
        { name: playingBack ? "Parar" : "Ouvir a gravação", act: togglePlayback, off: saving || !recording },
        ...(guided ? [{ name: "Ouvir a referência", act: listen, off: saving }] : []),
        { name: "Gravar de novo", act: record, off: saving },
      ],
    };
    if (step === "listening") return { main: { name: "Parar", icon: "stop", look: "preto", act: stopListening }, others: [{ name: "Gravar", act: record }] };
    if (listenFirst) return { main: { name: "Ouvir", icon: "play", look: "preto", act: listen }, others: [{ name: "Gravar sem ouvir", act: record }] };
    return { main: { name: "Gravar", icon: "record", look: "voz", act: record }, others: guided ? [{ name: "Ouvir de novo", act: listen }] : [] };
  }
}

/** O segundo clique de um clique duplo cairia no botão que acabou de aparecer no lugar. */
const once = (act: () => void) => (event: MouseEvent) => { if (event.detail < 2) act(); };

function Script({ sample }: { sample: Exclude<Sample, { kind: "melodia" | "batida" }> }): ReactNode {
  if (sample.kind === "calibracao") return <div className="gravar-falar"><strong className="silaba">{sample.syllable}</strong><p>Faça este som {sample.repetitions} vezes, com um segundo de silêncio entre uma e outra.</p></div>;
  return <div className="gravar-falar"><strong>{sample.phrase}</strong><p>{contextOf(sample)}</p></div>;
}

function contextOf({ fixture, capture }: Extract<Sample, { kind: "pedido" }>): string {
  const place = fixture === "vazia" ? "Imagine o loop ainda vazio" : "Imagine teclado, baixo e bateria já tocando";
  return capture ? `${place}, e que você acabou de ${capture === "melodia" ? "cantar uma melodia" : "fazer uma batida com a boca"}.` : `${place}.`;
}
