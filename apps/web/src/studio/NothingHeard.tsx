import { allSung, remeasure } from "../state/take.ts";
import { useStudio } from "../state/studio.ts";
import { useVoice, type SungTake } from "../state/voice-state.ts";
import { Button } from "../ui/Button.tsx";
import { FLAT_VOICE } from "./poster.ts";
import { VoiceTrace } from "./Staff.tsx";

export function NothingHeard({ take }: { take: SungTake }) {
  const busy = useStudio((s) => s.thinking);
  const idle = useVoice((s) => s.step === "idle");
  const melody = take.heard.mode === "melodia", other = melody ? "batida" : "melodia";
  if (take.heard.talk) return <OnlyTalk off={busy || !idle} />;
  return (
    <section className="nada" role="status">
      <div className="nada-texto">
        <h1>Não ouvi {melody ? "notas" : "batidas"} nesse trecho.</h1>
        <p>{melody
          ? "Chegue mais perto do microfone e cante com “da” ou “ta”, uma sílaba por nota. Se era uma batida com a boca, posso ouvir de novo como batida."
          : "Chegue mais perto do microfone e faça sons curtos: tum, pá, ts. Se era uma melodia, posso ouvir de novo como melodia."}</p>
        <div className="botoes"><Button className="bt cheio" off={busy || !idle} onClick={() => void remeasure(other)}>Ouvir como {other}</Button></div>
      </div>
      <div className="nada-voz" aria-hidden="true"><VoiceTrace d={FLAT_VOICE} /></div>
    </section>
  );
}

/** Falou, não cantou, e não há a chave do Gemini para entender a fala. */
const OnlyTalk = ({ off }: { off: boolean }) => (
  <section className="nada" role="status">
    <div className="nada-texto">
      <h1>Ouvi você falar, mas não cantar.</h1>
      <p>Fale o pedido e, na mesma gravação, cante a melodia com “da” ou “ta”. Se isso já era o canto, posso ouvir de novo como canto.</p>
      <div className="botoes"><Button className="bt cheio" off={off} onClick={() => void allSung()}>Era tudo canto</Button></div>
    </div>
    <div className="nada-voz" aria-hidden="true"><VoiceTrace d={FLAT_VOICE} /></div>
  </section>
);
