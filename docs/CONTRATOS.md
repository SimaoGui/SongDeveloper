# Contratos entre as partes

| Pasta | Pacote | O que faz |
|---|---|---|
| `packages/core` | `@songdev/core` | Modelo da música, funções que o Helium pode chamar, histórico e contrato HTTP. Sem rede, sem áudio. |
| `packages/listen` | `@songdev/listen` | Gravação vira notas ou batidas. Funções puras sobre `Float32Array`, iguais no navegador e no Node. |
| `apps/server` | `@songdev/server` | Guarda a música, chama o Gemini Helium e aplica as funções. Só escuta em `127.0.0.1`. |
| `apps/web` | `@songdev/web` | Tela, microfone, loop e instrumentos. |
| `tools/timbres` | `@songdev/timbres` | Monta os arquivos de `apps/web/public/timbres`. Só roda à mão. |
| `tools/melody-model` | (Python) | Treina a rede de melodia e escreve `packages/listen/src/melody/weights.ts`. Só roda à mão. |
| `tools/phase0` | `@songdev/phase0` | Roteiro de gravações e avaliação da Fase 0. |

## Regras

1. O detector mede as notas; o Helium só interpreta o pedido. Notas cantadas nunca passam pelo modelo: ele responde `events_from: "captured"`.
2. Toda mudança na música passa por `applyCommand`. Se um comando falha, a música continua como estava.
3. Um pedido da pessoa vira uma versão no histórico, mesmo com várias funções.
4. O servidor é o dono da música. O navegador mostra o que ele devolve.
5. Tempos da música são em batidas (semínimas), a partir do início do loop. Segundos só existem no áudio.
6. A chave do Gemini fica no `.env` do servidor e nunca chega ao navegador nem aos registros.
7. Textos da tela em português do Brasil. Código e nomes de funções em inglês.
8. Importações locais com extensão `.ts`.

## Timbres

- O catálogo é `TIMBRES`, em `packages/core/src/timbres.ts`: `label` para listas, `name` para frases. O primeiro de cada instrumento é o padrão. O identificador de um timbre nunca muda, porque fica gravado nas músicas.
- `part.timbre` é opcional. Leia sempre por `timbreOf(part)`, que cobre músicas antigas e nomes desconhecidos.
- Um timbre define o instrumento. `set_instrument` aceita só `timbre`; se vier também um `instrument` diferente, vale o timbre.
- Toda nota passa por `playNote` e toda batida por `playDrum`, em `apps/web/src/audio/voices.ts`. Enquanto a gravação não chega, ou se ela falha, toca o sintetizador do mesmo instrumento. A exportação espera a gravação.
- Um timbre novo pede uma linha no catálogo, uma em `VOICES` (ou um kit em `kits.ts`) e, se for gravado, uma em `tools/timbres/src/sources.ts`. O volume de cada um foi medido, para trocar de timbre não mudar a mistura.
- A tela usa `useTimbre(part)`, que dá o atual, as opções e a troca, e `hearTimbre(partId, timbre)`, que toca uma prévia sem mudar a música.
- O desenho da onda de cada timbre sai do som dele: `node tools/timbres/src/waves.cjs` escreve `apps/web/src/audio/timbre-waves.ts`.

## Do canto às notas

1. `pitch.ts` e `notes.ts` ouvem a gravação e devolvem o que saiu da boca: `DetectedNote`, com altura em semitons quebrados, começo, duração e volume. Nada é arredondado aqui.
2. `melody/understand.ts` procura a melodia que a pessoa quis cantar. Altura e ritmo são decididos juntos, por busca em feixe: cada explicação paga pelo quanto o canto se afasta dela e pelo quanto ela é incomum como melodia. Devolve até três leituras diferentes.
3. `apps/web/src/mic/analyse.ts` (`fitToLoop`) encaixa uma leitura no loop, conforme a ajuda escolhida: "Como cantei" só arredonda, "Leve" conserta as que passaram perto, "Inteligente" usa a leitura inteira. Mudar a ajuda, a versão ou o encaixe não ouve a gravação de novo.
4. As correções à mão (`take.edits`) valem por cima de tudo isso e guardam o Hz cantado.

- O tom da música, quando existe, entra na busca. Sem tom, vale a transposição mais perto da voz, e o primeiro canto que tiver três notas diferentes define o tom, somado ao que já foi cantado antes.
- O tom que a tela mostrou vai com o canto (`capture.key`) e é o que a música guarda. `keySung` marca que ele veio do canto: apagada a última parte com notas, ele deixa de valer. O tom escolhido pela pessoa fica.
- `part.voice` é a linha da voz, em batidas e semitons, só para desenhar. É opcional, não se repete com a frase e some quando a parte é transposta.
- A leitura ao vivo (`mic/live.ts`) é só um retorno na hora. Ao terminar, a gravação inteira é ouvida de novo.

### De onde vêm os números

- `melody/weights.ts`: rede pequena (30 mil pesos) treinada só com as melodias do [POP909](https://github.com/music-x-lab/POP909-Dataset), do Music X Lab, licença MIT.
- `TUNING`, em `understand.ts`, e os pesos de `fragments.ts`: ajustados em gravações de pessoas cantarolando do [HumTrans](https://huggingface.co/datasets/dadinghh2/HumTrans), licença CC BY-NC 4.0. Ele também serviu para escolher em que passo parar o treino da rede. Nenhuma gravação nem anotação dele está neste repositório.
- Medida em 124 gravações que não participaram de nenhum ajuste, contando só as notas com altura e tempo certos:

| Quem canta | Antes | Agora |
|---|---|---|
| Como nas gravações | 67% | 79% |
| Com erros de amador somados | 25% | 60% |
| Com erros grandes somados | 17% | 33% |

## Tela

- O desenho aprovado está em `styles/estudio.css`. O que o desenho não previu fica em `styles/complementos.css`. As larguras são do app, não da janela: celular até 759 px, tablet até 1119 px, computador acima disso.
- Preto é a música, laranja é a voz. Nenhuma outra cor.
- `state/view.ts` diz o que ocupa o palco: sempre uma coisa só. `state/panel.ts` cuida do painel ao lado, um por vez.
- Um botão que pode ficar indisponível usa `ui/Button.tsx`, para o foco não se perder.
- `node apps/web/test/e2e/smoke.cjs` passa por tudo em um navegador de verdade, com uma API de mentira. Com um nome no fim (`estudio`, `timbres`, `canto`, `correcao` ou `gravacoes`) roda só aquela parte.
