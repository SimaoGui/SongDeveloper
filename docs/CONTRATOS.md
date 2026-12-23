# Contratos entre as partes

| Pasta | Pacote | O que faz |
|---|---|---|
| `packages/core` | `@songdev/core` | Modelo da música, funções que o Helium pode chamar, histórico e contrato HTTP. Sem rede, sem áudio. |
| `packages/listen` | `@songdev/listen` | Gravação vira notas ou batidas. Funções puras sobre `Float32Array`, iguais no navegador e no Node. |
| `apps/server` | `@songdev/server` | Guarda a música, chama o Gemini Helium e aplica as funções. Só escuta em `127.0.0.1` e só responde a este computador e ao endereço privado do Tailscale em `SONGDEV_PRIVATE_HOST`. |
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

1. `ear.ts` ouve a gravação, com `noise.ts`, `pitch.ts` e `notes.ts`, e devolve o que saiu da boca: `DetectedNote`, com altura em semitons quebrados, começo, duração e volume. Nada é arredondado aqui.
2. `melody/laps.ts` procura a frase repetida a cada volta do loop e junta as voltas em uma só.
3. `melody/understand.ts` procura a melodia que a pessoa quis cantar. Altura e ritmo são decididos juntos, por busca em feixe: cada explicação paga pelo quanto o canto se afasta dela e pelo quanto ela é incomum como melodia. Devolve até três leituras diferentes.
4. `apps/web/src/mic/analyse.ts` (`fitToLoop`) encaixa uma leitura no loop, conforme a ajuda escolhida: "Como cantei" só arredonda, "Leve" conserta as que passaram perto, "Inteligente" usa a leitura inteira. Mudar a ajuda, a versão ou o encaixe não ouve a gravação de novo.
5. As correções à mão (`take.edits`) valem por cima de tudo isso e guardam o Hz cantado.

- O tom da música, quando existe, entra na busca. Sem tom, vale a transposição mais perto da voz, e o primeiro canto que tiver três notas diferentes define o tom, somado ao que já foi cantado antes.
- O tom que a tela mostrou vai com o canto (`capture.key`) e é o que a música guarda. `keySung` marca que ele veio do canto: apagada a última parte com notas, ele deixa de valer. O tom escolhido pela pessoa fica.
- `part.voice` é a linha da voz, em batidas e semitons, só para desenhar. É opcional, não se repete com a frase e some quando a parte é transposta.
- A leitura ao vivo (`mic/live.ts`) é só um retorno na hora. As notas vêm do `Ear`.

### Ouvir enquanto a pessoa canta

- `Ear` recebe a gravação em pedaços: `push` limpa o ruído e mede a altura do que já chegou, e `finish` faz só o que precisa da gravação inteira. O resultado é igual ao de ouvir tudo de uma vez, qualquer que seja o tamanho dos pedaços. Há um teste para isso.
- No navegador, `Following` (`mic/listener.ts`) manda os pedaços para o Worker durante o canto. Se algo falhar no caminho, a gravação inteira é ouvida no fim, como antes.
- Por minuto de canto, a espera depois do Pronto caiu de 3,9 s para 1,4 s no computador de teste.

### A frase cantada mais de uma vez

- As voltas são comparadas nota a nota, aceitando outra afinação, outro andamento e notas que faltam. A repetição tem que seguir o loop: a frase dura uma volta, duas ou quatro. Quem para no meio da última volta não perde o resto da frase.
- A nota i da frase junta é a nota i da primeira volta, corrigida pela média das outras. Por isso a linha da voz desenhada é a da primeira.
- `Heard.laps` diz quantas vezes a pessoa cantou. A tela mostra isso e deixa ficar só com a primeira.
- Medida em 200 frases que a mesma pessoa gravou duas vezes, nenhuma delas usada no ajuste. Notas com altura e tempo certos, contando também os casos em que o app não percebe a repetição:

| Quem canta | Só a primeira volta | Duas voltas juntas | Repetições percebidas |
|---|---|---|---|
| Como nas gravações | 79% | 82% | 98% |
| Com erros de amador somados | 54% | 62% | 82% |
| Com erros grandes somados | 30% | 37% | 55% |

- O que ele erra: juntou 2% das frases de músicas diferentes, e de 4% a 6% das frases vizinhas que não são iguais na partitura. Algumas dessas são quase a mesma melodia.

### Ruído do microfone

- `packages/listen/src/noise.ts` usa o [RNNoise](https://github.com/xiph/rnnoise) (licença BSD), compilado para WebAssembly no pacote [simple-rnnoise-wasm](https://github.com/JSmith01/simple-rnnoise-wasm) (MIT). `NoiseFilter` limpa o som em pedaços, e `onlySung` tira as notas que o ruído ainda inventou. O som limpo sai sempre em 48 kHz e no tempo certo, qualquer que seja a taxa do microfone.
- Só o canto passa por ele. Na batida com a boca, "ts" e "pá" são ruído e sumiriam. A fala vai para o Gemini como foi gravada: um [estudo com quatro modelos de fala](https://arxiv.org/abs/2512.17562), entre eles um Gemini, mediu mais erros depois de tirar o ruído. A medida do atraso e as gravações de teste também guardam o som original.
- Se o supressor não abrir, o app segue sem ele. A pessoa pode desligá-lo em Ajustes, por exemplo para tocar um instrumento no microfone.
- Escolhido por medição entre RNNoise (dois modelos), DeepFilterNet3 e GTCRN: foi o único que manteve todas as notas do canto limpo. O modelo grande do RNNoise 0.2 e o DeepFilterNet3 apagam parte do canto.
- Medida em 50 cantos e 150 misturas com ruídos do [ESC-50](https://github.com/karolpiczak/ESC-50) e de fala, que não participaram do ajuste. Notas com altura e tempo certos:

| Ruído | Sem o supressor | Com ele |
|---|---|---|
| Nenhum | 78,5% | 78,8% |
| Fraco (20 dB abaixo da voz) | 76,6% | 78,5% |
| Médio (10 dB abaixo) | 70,4% | 74,0% |
| Forte (5 dB abaixo) | 60,2% | 67,5% |
| Só ruído, sem canto | 90 de 150 gravações viram notas | 28 de 150 |

- O que ele não resolve: outra pessoa falando ou uma sirene, que têm altura como o canto.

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
- A barra de tocar se arrasta na régua ou em qualquer faixa (`studio/Ruler.tsx`), com mouse, dedo ou setas. Enquanto a pessoa arrasta, só o desenho anda; ao soltar, `Engine.seek` leva a música. Perto de uma batida ela gruda, e um clique sem arrastar continua sendo da nota embaixo dela.
- Quem começa a tocar no meio de uma nota ouve o resto dela (`Timeline`).
- O projeto baixado (`.songdev`) é um JSON com `app` e `song`, a mesma música do `song.json`. O WAV também leva a música, em um trecho próprio, `SDev` (`audio/wav.ts`): tocadores o ignoram, e programas que regravam o arquivo o jogam fora. `studio/open.ts` lê os dois e manda para `POST /api/open`, que troca a música e deixa desfazer. Quem recebe um desses arquivos recebe as partes, com o traço do canto.
- Um botão que pode ficar indisponível usa `ui/Button.tsx`, para o foco não se perder.
- `node apps/web/test/e2e/smoke.cjs` passa por tudo em um navegador de verdade, com uma API de mentira. Com um nome no fim (`estudio`, `barra`, `timbres`, `abrir`, `canto`, `ruido`, `voltas`, `correcao` ou `gravacoes`) roda só aquela parte.
