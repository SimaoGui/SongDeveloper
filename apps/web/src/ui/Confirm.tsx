import { useEffect, useRef } from "react";
import { create } from "zustand";

interface Question { text: string; yes: string; no: string; answer: (ok: boolean) => void }
const useQuestion = create<{ question: Question | null }>(() => ({ question: null }));

/** Pergunta antes de perder algo que não volta. */
export function confirmFirst(text: string, yes: string, no = "Voltar"): Promise<boolean> {
  useQuestion.getState().question?.answer(false);
  return new Promise((answer) => useQuestion.setState({ question: { text, yes, no, answer } }));
}

/** Fica uma vez só na página. */
export function ConfirmDialog() {
  const question = useQuestion((s) => s.question);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (question) dialog.current?.showModal(); }, [question]);
  const reply = (ok: boolean) => {
    // Fechar primeiro devolve o foco a quem perguntou, antes de a resposta mudar a tela.
    dialog.current?.close();
    useQuestion.setState({ question: null });
    question?.answer(ok);
  };
  return (
    <dialog ref={dialog} className="pergunta" role="alertdialog" aria-labelledby="pergunta-texto" onCancel={(e) => { e.preventDefault(); reply(false); }}>
      {question && (
        <>
          <p id="pergunta-texto">{question.text}</p>
          <div className="botoes">
            <button type="button" className="bt cheio" autoFocus onClick={() => reply(false)}>{question.no}</button>
            <button type="button" className="bt preto" onClick={() => reply(true)}>{question.yes}</button>
          </div>
        </>
      )}
    </dialog>
  );
}
