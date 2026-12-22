import { guessKey, keyLabel } from "@songdev/core";
import { useStudio } from "../state/studio.ts";
import { ask, discardTake, isEmptyCapture, playTake, refit, remeasure, startSinging, useVoice } from "../state/voice.ts";
import { Icon } from "../ui/icons.tsx";
import { hasKey } from "../ui/instruments.ts";

const NAMES = {
  melodia: ["Teclado base", "Baixo", "Cordas", "Órgão", "Sintetizador solo"],
  batida: ["Bateria"],
};
const FIRMNESS = [{ label: "Solto", value: 0.35 }, { label: "Médio", value: 0.75 }, { label: "Firme", value: 1 }];

/** Depois de cantar: conferir, acertar o encaixe e dizer o que é. */
export function TakeReview() {
  const take = useVoice((s) => s.take);
  const request = useVoice((s) => s.request);
  const step = useVoice((s) => s.step);
  const song = useStudio((s) => s.song);
  const thinking = useStudio((s) => s.thinking);
  if (!take || step === "counting" || step === "singing") return null;
  const { mode } = take.heard;
  const empty = isEmptyCapture(take.capture);
  const busy = thinking || step !== "idle";
  const { fit } = take;
  // Sem tom definido, oferece o que o próprio canto sugere.
  const key = fit.key ?? (hasKey(song) ? song.key : guessKey(take.capture.notes));
  const other = mode === "melodia" ? "batida" : "melodia";

  return (
    <section className="conferir" aria-label="O que você cantou">
      {empty
        ? <p className="conferir-pergunta" role="status">Não identifiquei {mode === "melodia" ? "notas" : "batidas"} nesse trecho. Chegue mais perto do microfone e cante com a voz firme, ou tente ouvir como {other}.</p>
        : (
          <div className="conferir-nome">
            <p className="conferir-pergunta" id="o-que-e">{request ? "Coloco na música?" : "O que é isso que você cantou?"}</p>
            <div className="fichas" role="group" aria-labelledby="o-que-e">
              {request
                ? <button type="button" className="ficha" disabled={busy} onClick={() => void ask(request)}>Usar neste pedido</button>
                : NAMES[mode].map((name) => <button key={name} type="button" className="ficha" disabled={busy} onClick={() => void ask({ text: `Coloca o que eu cantei como ${name.toLowerCase()}` })}>{name}</button>)}
            </div>
            {!request && <p className="dica">Ou diga do seu jeito, falando ou escrevendo aí embaixo.</p>}
          </div>
        )}
      <div className="conferir-encaixe">
        {!empty && (
          <>
            <fieldset className="opcoes" disabled={busy}>
              <legend>Tempo</legend>
              {FIRMNESS.map(({ label, value }) => (
                <label key={label}><input type="radio" name="firmeza" checked={Math.abs(fit.strength - value) < 0.13} onChange={() => refit({ strength: value })} /><span>{label}</span></label>
              ))}
            </fieldset>
            <label className="marcar"><input type="checkbox" checked={fit.fromFirst} disabled={busy} onChange={(e) => refit({ fromFirst: e.target.checked })} />Começar no tempo 1</label>
            {mode === "melodia" && key && <label className="marcar"><input type="checkbox" checked={fit.key !== null} disabled={busy} onChange={(e) => refit({ key: e.target.checked ? key : null })} />Ajustar a {keyLabel(key)}</label>}
          </>
        )}
        <button type="button" className="botao com-texto" disabled={busy} onClick={() => remeasure(other)}>Ouvir como {other}</button>
        <span className="conferir-acoes">
          {!empty && <button type="button" className="botao com-texto" disabled={busy} onClick={playTake}><Icon name="play" />Ouvir</button>}
          <button type="button" className="botao com-texto" disabled={busy} onClick={() => void startSinging()}><Icon name="voice" />Cantar de novo</button>
          <button type="button" className="botao com-texto" disabled={busy} onClick={() => discardTake()}><Icon name="close" />Descartar</button>
        </span>
      </div>
    </section>
  );
}
