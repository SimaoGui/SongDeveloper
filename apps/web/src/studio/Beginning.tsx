import { ask } from "../state/request.ts";
import { useStudio } from "../state/studio.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { pickFile } from "./open.ts";
import { POSTER_BEATS, POSTER_NOTES, POSTER_VOICE, posterAt } from "./poster.ts";
import { VoiceTrace } from "./Staff.tsx";
import { across, voicePath } from "./staff.ts";

const EXAMPLES = ["Quero um teclado base tocando assim", "Monta uma bateria de disco pra mim", "Cria uma linha de baixo simples"];
const VOICE = voicePath(POSTER_VOICE, POSTER_BEATS, posterAt);

/** Primeira vez, ou música sem nenhuma parte. */
export function Beginning() {
  const status = useStudio((s) => s.status);
  const busy = useStudio((s) => s.thinking) || status !== "ready";
  return (
    <section className="comeco">
      <div className="comeco-texto">
        <div>
          <h1>Cantarole. O resto a gente acerta.</h1>
          <p>Aperte Cantar, diga o que quer e cante em seguida: “uma guitarra dedilhando assim: da da da”. Se sair do tom, o app procura a nota que você quis cantar.</p>
        </div>
        <div className="pedir">
          <h3>Prefere pedir pronto?</h3>
          <ul>
            {EXAMPLES.map((text) => <li key={text}><Button off={busy} onClick={() => void ask({ text })}>“{text}”<Icon name="go" /></Button></li>)}
            <li><Button off={status !== "ready"} onClick={pickFile}>Abrir um projeto salvo<Icon name="open" /></Button></li>
          </ul>
        </div>
      </div>
      <div className="cartaz" aria-hidden="true"><div className="miolo">
        <VoiceTrace d={VOICE} />
        {POSTER_NOTES.map(({ midi, from, beats }) => <i key={from} className="nota" style={{ left: across(from, POSTER_BEATS), width: across(beats, POSTER_BEATS), top: `${posterAt(midi)}%` }} />)}
      </div></div>
    </section>
  );
}
