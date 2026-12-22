import { keyLabel } from "@songdev/core";
import { useId, useRef, useState, type ReactNode } from "react";
import { HELPS } from "../mic/analyse.ts";
import { ask } from "../state/request.ts";
import { useStudio } from "../state/studio.ts";
import { deletePicked, discardTake, extendLoop, pickNote, remeasure, replayTake, setHelp, setStrength, shiftPicked, startOnOne, takePastLoop, undoCorrections } from "../state/take.ts";
import { startSinging } from "../state/voice.ts";
import { isEmptyCapture, useVoice, type SungTake } from "../state/voice-state.ts";
import { Button } from "../ui/Button.tsx";
import { useFocusHandoff } from "../ui/hooks.ts";
import { Icon } from "../ui/icons.tsx";
import { hasKey } from "../ui/instruments.ts";
import type { NoteActions } from "./NotePicker.tsx";
import { NoteTools } from "./NoteTools.tsx";
import { SINGING_TIP } from "./tips.ts";

const NAMES = {
  melodia: ["Teclado base", "Baixo", "Cordas", "Órgão", "Sintetizador solo"],
  batida: ["Bateria"],
};
const FIRMNESS = [{ label: "Solto", value: 0.35 }, { label: "Médio", value: 0.75 }, { label: "Firme", value: 1 }];
const bars = (n: number) => `${n} ${n === 1 ? "compasso" : "compassos"}`;

export const takeActions: NoteActions = { pick: pickNote, shift: shiftPicked, remove: deletePicked };

/** Depois de cantar: conferir, corrigir notas e dizer o que é. */
export function TakeReview() {
  const take = useVoice((s) => s.take);
  return take && <Review take={take} />;
}

function Review({ take }: { take: SungTake }) {
  const { request, step, picked } = useVoice();
  const thinking = useStudio((s) => s.thinking);
  const keyIsGuess = useStudio((s) => !hasKey(s.song)) && take.fit.key !== null;
  const [adjusting, setAdjusting] = useState(false);
  const section = useRef<HTMLElement>(null);
  const panel = useId();
  useFocusHandoff(section, () => document.getElementById("cantar"));

  const { mode } = take.heard;
  const { notes } = take.capture;
  const empty = isEmptyCapture(take.capture);
  const busy = thinking || step !== "idle";
  const chosen = picked === null ? undefined : notes[picked];
  const other = mode === "melodia" ? "batida" : "melodia";
  const asOther = <Button className="botao com-texto" off={busy} onClick={() => void remeasure(other)}>Ouvir como {other}</Button>;

  return (
    <section className="conferir" aria-label="O que você cantou" ref={section}>
      <div className="conferir-nome">
        {empty
          ? <p className="conferir-pergunta" role="status">Não identifiquei {mode === "melodia" ? `notas nesse trecho. Chegue mais perto do microfone. ${SINGING_TIP.melodia}.` : "batidas nesse trecho. Chegue mais perto do microfone e faça sons curtos."}</p>
          : (
            <>
              <p className="conferir-pergunta" id="o-que-e">{request ? "Coloco na música?" : "O que é isso que você cantou?"}</p>
              <div className="fichas" role="group" aria-labelledby="o-que-e">
                {request
                  ? <Button className="ficha" off={busy} onClick={() => void ask(request)}>Usar neste pedido</Button>
                  : NAMES[mode].map((name) => <Button key={name} className="ficha" off={busy} onClick={() => void ask({ text: `Coloca o que eu cantei como ${name.toLowerCase()}` })}>{name}</Button>)}
              </div>
              {!request && <p className="dica">Ou diga do seu jeito, falando ou escrevendo aí embaixo.</p>}
            </>
          )}
      </div>
      <div className="conferir-lado">
        <div className="conferir-acoes">
          {!empty && <Button className="botao com-texto" off={busy} onClick={replayTake}><Icon name="play" />Ouvir</Button>}
          <Button className="botao com-texto" off={busy} onClick={() => void startSinging()}><Icon name="voice" />Cantar de novo</Button>
          <Button className="botao com-texto" off={busy} onClick={() => discardTake()}><Icon name="close" />Descartar</Button>
          {empty ? asOther : <button type="button" className="botao com-texto abrir" aria-expanded={adjusting} aria-controls={panel} onClick={() => setAdjusting(!adjusting)}>Ajustar<Icon name="chevron" size={18} /></button>}
        </div>
        {notes.length > 0 && (
          <div className="corrigir">
            {chosen ? <NoteTools pitch={chosen.pitch} actions={takeActions} only={notes.length === 1} /> : <p className="dica">{keyIsGuess && `Notas no tom de ${keyLabel(take.fit.key!)}, pelo que você cantou. `}Saiu alguma errada? Clique nela no desenho.</p>}
            {take.edits.size > 0 && <Button className="botao com-texto" off={busy} onClick={undoCorrections}>Voltar como cantei</Button>}
          </div>
        )}
      </div>
      <PastLoop take={take} busy={busy} />
      {adjusting && !empty && <Adjust id={panel} take={take} busy={busy}>{asOther}</Adjust>}
    </section>
  );
}

/** Cantou mais que o loop: diz o que ficou de fora e oferece um loop em que tudo cabe. */
function PastLoop({ take, busy }: { take: SungTake; busy: boolean }) {
  const past = takePastLoop(take);
  if (!past) return null;
  return (
    <p className="conferir-passou" role="status">
      <span>Você cantou mais que {bars(take.fit.loopBeats / 4)}, o tamanho do loop. Só a primeira volta entrou.</span>
      {past.bars && <Button className="botao com-texto" off={busy} onClick={() => void extendLoop(past.bars!)}>Aumentar o loop para {bars(past.bars)}</Button>}
    </p>
  );
}

function Adjust({ id, take, busy, children }: { id: string; take: SungTake; busy: boolean; children: ReactNode }) {
  const { fit } = take;
  return (
    <div className="conferir-ajustar" id={id}>
      <fieldset className="opcoes" disabled={busy}>
        <legend>Tempo</legend>
        {FIRMNESS.map(({ label, value }) => (
          <label key={label}><input type="radio" name="firmeza" checked={Math.abs(fit.strength - value) < 0.13} onChange={() => setStrength(value)} /><span>{label}</span></label>
        ))}
      </fieldset>
      <label className="marcar"><input type="checkbox" checked={fit.fromFirst} disabled={busy} onChange={(e) => startOnOne(e.target.checked)} />Começar no tempo 1</label>
      {take.heard.mode === "melodia" && <select value={fit.help} disabled={busy} onChange={(e) => setHelp(HELPS.find((help) => help === e.target.value)!)}>{HELPS.map((help) => <option key={help}>{help}</option>)}</select>}
      {children}
    </div>
  );
}
