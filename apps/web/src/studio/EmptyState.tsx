import { ask, useVoice } from "../state/voice.ts";
import { useStudio } from "../state/studio.ts";
import { Icon, type IconName } from "../ui/icons.tsx";

const EXAMPLES: { text: string; what: string; icon: IconName }[] = [
  { text: "Quero um teclado base tocando assim", what: "Você canta, e o teclado toca o que você cantou.", icon: "keys" },
  { text: "Monta uma bateria de disco pra mim", what: "A batida sai pronta e o loop começa.", icon: "drums" },
  { text: "Cria uma linha de baixo simples", what: "Um baixo escrito para o tom da música.", icon: "bass" },
  { text: "Coloca o andamento em 96", what: "Dá para mudar a música toda falando.", icon: "metronome" },
];

export function EmptyState() {
  const busy = useStudio((s) => s.thinking || s.status !== "ready");
  const idle = useVoice((s) => s.step === "idle" && !s.take);
  if (!idle) return null;
  return (
    <section className="comeco">
      <h2>O loop está vazio. Peça o primeiro instrumento.</h2>
      <ul>
        {EXAMPLES.map(({ text, what, icon }) => (
          <li key={text}>
            <button type="button" disabled={busy} onClick={() => void ask({ text })}>
              <Icon name={icon} size={26} /><strong>“{text}”</strong><span>{what}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
