# Contratos entre as partes

| Pasta | Pacote | O que faz |
|---|---|---|
| `packages/core` | `@songdev/core` | Modelo da música, funções que o Helium pode chamar, histórico e contrato HTTP. Sem rede, sem áudio. |
| `packages/listen` | `@songdev/listen` | Gravação vira notas ou batidas. Funções puras sobre `Float32Array`, iguais no navegador e no Node. |
| `apps/server` | `@songdev/server` | Guarda a música, chama o Gemini Helium e aplica as funções. Só escuta em `127.0.0.1` e só responde a este computador e ao endereço privado do Tailscale em `SONGDEV_PRIVATE_HOST`. |
| `apps/web` | `@songdev/web` | Tela, microfone, loop e instrumentos. |
| `tools/timbres` | `@songdev/timbres` | Monta os arquivos de `apps/web/public/timbres`. Só roda à mão. |
| `tools/melody-model` | (Python) | Treina a rede de melodia e escreve `packages/listen/src/melody/weights.ts`. Só roda à mão. |
| `tools/talk-model` | (Python) | Treina a rede que separa fala e canto e escreve `packages/listen/src/talk-weights.ts`. Só roda à mão. |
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

## Seções

- O loop continua sendo o material da música. `song.sections` é a ordem em que ele toca: cada seção tem nome, compassos e `silent`, as partes que não tocam nela. Sem o campo, a música é um loop só, como as antigas.
- `silent` guarda quem fica de fora, e não quem toca: assim uma parte nova entra na música inteira. Apagar a parte tira o nome dela dessas listas.
- Uma seção repete o loop até completar os compassos e pode acabar no meio dele. O nome pode se repetir; o identificador, não (`refrao`, `refrao-2`), e ele não muda quando o nome muda.
- As contas ficam em `packages/core/src/sections.ts`. `songTurns` diz que voltas do loop a música tem, na ordem; `sectionLabel` e `inSections` dão o nome para a tela e para as frases; `suggestSections` escolhe quem toca em cada trecho quando a pessoa só diz os nomes.
- Comandos: `set_sections` monta a ordem inteira (lista vazia volta a um loop só), `edit_section` mexe em uma, `place_part` põe ou tira uma parte, e `add_part.sections` já coloca a parte nova só ali. `transport` leva para uma seção e liga ou desliga a repetição.
- No áudio, `Timeline` anda de volta em volta (`Turn`). Notas novas esperam a próxima volta, mas quem toca na seção muda na hora. `Engine.repeat` prende a música em uma seção. Enquanto a pessoa canta e confere, a seção atual toca em voltas inteiras (`rehearse`), para o canto caber no loop.
- Com uma seção se repetindo, o que entra de novo entra só nela, por pedido ou pelo botão Colocar.
- Volume, efeitos e notas são da parte, e valem na música inteira.
- O WAV de uma música com seções vai do começo ao fim, com a última nota sumindo. As notas entram na mesa aos poucos (`render.ts`); no computador de teste, dez minutos com sete partes levaram 50 s.

## Timbres

- O catálogo é `TIMBRES`, em `packages/core/src/timbres.ts`: `label` para listas, `name` para frases. O primeiro de cada instrumento é o padrão. O identificador de um timbre nunca muda, porque fica gravado nas músicas.
- `part.timbre` é opcional. Leia sempre por `timbreOf(part)`, que cobre músicas antigas e nomes desconhecidos.
- Um timbre define o instrumento. `set_instrument` aceita só `timbre`; se vier também um `instrument` diferente, vale o timbre.
- Toda nota passa por `playNote` e toda batida por `playDrum`, em `apps/web/src/audio/voices.ts`. Enquanto a gravação não chega, ou se ela falha, toca o sintetizador do mesmo instrumento. A exportação espera a gravação.
- Um timbre novo pede uma linha no catálogo, uma em `VOICES` (ou um kit em `kits.ts`) e, se for gravado, uma em `tools/timbres/src/sources.ts`, com crédito em `CREDITOS.txt`. Só entra gravação CC0 ou CC BY. O passo a passo está em `tools/timbres/README.md`.
- `node tools/timbres/src/levels.cjs [timbres]` toca cada um no navegador, mede afinação e volume e diz por quanto multiplicar o `level` dele em `voices.ts`, para trocar de timbre não mudar a mistura.
- Na gravação, `breath` abre o brilho com a força da nota, em sopros, arcos e vozes, e `vibrato` entra só nas notas longas, para as gravações que vieram sem ele.
- As baterias acústica e de rock tocam gravações. `kitSlot`, em `kits.ts`, escolhe qual pela força da batida e pela vez dela no loop (`nth`), para a mesma gravação não se repetir. O som calculado do kit cobre a falta do arquivo e dá o volume que as gravações seguem.
- Na mesa (`mixer.ts`), som mono e estéreo saem no mesmo volume. Um timbre medido direto por `levels.cjs` mantém a proporção dentro da música.
- Quem pode fazer solo, naipe ou baixo quando o pedido não traz notas está em `apps/server/src/arrange.ts`. Instrumento novo precisa de uma escolha lá e das palavras em `offline.ts`.
- A tela usa `useTimbre(part)`, que dá o atual, as opções e a troca, e `hearTimbre(partId, timbre)`, que toca uma prévia sem mudar a música.
- O desenho da onda de cada timbre sai do som dele: `node tools/timbres/src/waves.cjs` escreve `apps/web/src/audio/timbre-waves.ts`.

## Do canto às notas

1. `ear.ts` ouve a gravação, com `noise.ts`, `pitch.ts` e `notes.ts`, e devolve o que saiu da boca: `DetectedNote`, com altura em semitons quebrados, começo, duração e volume. Nada é arredondado aqui.
2. `talk.ts` acha o que a pessoa falou antes ou depois de cantar. Isso não vira nota: vai como pedido.
3. `melody/laps.ts` procura a frase repetida a cada volta do loop e junta as voltas em uma só.
4. `melody/understand.ts` procura a melodia que a pessoa quis cantar. Altura e ritmo são decididos juntos, por busca em feixe: cada explicação paga pelo quanto o canto se afasta dela e pelo quanto ela é incomum como melodia. Devolve até três leituras diferentes.
5. `apps/web/src/mic/analyse.ts` (`fitToLoop`) encaixa uma leitura no loop, conforme a ajuda escolhida: "Como cantei" só arredonda, "Leve" conserta as que passaram perto, "Inteligente" usa a leitura inteira. Mudar a ajuda, a versão ou o encaixe não ouve a gravação de novo.
6. As correções à mão (`take.edits`) valem por cima de tudo isso e guardam o Hz cantado.

- O tom da música, quando existe, entra na busca. Sem tom, vale a transposição mais perto da voz, e o primeiro canto que tiver três notas diferentes define o tom, somado ao que já foi cantado antes.
- O tom que a tela mostrou vai com o canto (`capture.key`) e é o que a música guarda. `keySung` marca que ele veio do canto: apagada a última parte com notas, ele deixa de valer. O tom escolhido pela pessoa fica.
- `part.voice` é a linha da voz, em batidas e semitons, só para desenhar. É opcional, não se repete com a frase e some quando a parte é transposta.
- A leitura ao vivo (`mic/live.ts`) é só um retorno na hora. As notas vêm do `Ear`.

### Ouvir enquanto a pessoa canta

- `Ear` recebe a gravação em pedaços: `push` limpa o ruído e mede a altura do que já chegou, e `finish` faz só o que precisa da gravação inteira. O resultado é igual ao de ouvir tudo de uma vez, qualquer que seja o tamanho dos pedaços. Há um teste para isso.
- No navegador, `Following` (`mic/listener.ts`) manda os pedaços para o Worker durante o canto. Se algo falhar no caminho, a gravação inteira é ouvida no fim, como antes.
- Por minuto de canto, a espera depois do Pronto caiu de 3,9 s para 1,4 s no computador de teste.

### O pedido e o canto na mesma gravação

"Quero uma guitarra dedilhando assim: da da da", tudo no botão Cantar.

- `findTalk` (`packages/listen/src/talk.ts`) lê a curva de altura e as notas que o `Ear` já mediu. Uma rede de 6 neurônios diz, a cada 50 ms, se o som em volta parece canto: no canto a altura para em patamares, na fala ela nunca para. Depois vale o corte que explica melhor a gravação inteira, de preferência em uma pausa. Leva uns 12 ms por minuto.
- A gravação começa no toque do botão, então dá para falar já na contagem. O que soa nela e não é fala fica de fora, como antes.
- `Heard.talk` guarda os trechos. `voice.ts` corta a fala da gravação original e manda para o Helium junto com as notas (`request` e `capture`). Se um pedido já esperava o canto, os dois vão juntos, e `take.waiting` guarda o que esperava, para o caso de a pessoa descartar o canto.
- Só fala, sem canto, vale como o botão Falar. Sem a chave do Gemini, a fala fica de fora e um aviso explica.
- O canto nunca segue sozinho: a conferência fica na tela, com tudo liberado, até a pessoa tocar em "Usar neste pedido". Antes o app enviava logo, e as opções travavam e sumiam durante a resposta do Helium. O botão "Era tudo canto" desfaz a separação sem gravar de novo.
- Em uma música vazia, a melodia que vem depois da fala vai para o tempo 1. Com outras partes, ela fica onde foi cantada.
- Medida em gravações montadas com fala em português e canto de pessoas que não participaram do treino nem do ajuste:

| Gravação | O app acerta |
|---|---|
| Fala e depois canto, cantarolando | 92 de 99 |
| Fala e depois canto lírico | 25 de 32 |
| Só canto | 202 de 205 |
| Só fala | 29 de 32 |

- Quando ele acerta, o corte cai a menos de 0,1 s do lugar certo na metade das vezes, e a menos de 0,7 s em nove de cada dez. Das notas cantadas, 0,2% se perdem.
- O que ele erra: declamar devagar e no mesmo tom passa por canto, e as outras 7 falas daquelas 99 também. Aí as palavras viram notas, como acontecia antes. No modo Batida nada é separado.
- As gravações de teste juntam pessoas diferentes falando e cantando, sem ruído de sala. Falta medir com alguém fazendo as duas coisas no mesmo microfone.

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
- `talk-weights.ts`: rede treinada com fala do [Multilingual LibriSpeech](https://www.openslr.org/94/) e do [FLEURS](https://huggingface.co/datasets/google/fleurs), as duas em português, e com canto do [VocalSet](https://zenodo.org/records/1193957) e do [FSD50K](https://zenodo.org/records/4060432). Tudo CC BY 4.0, menos os clipes do FSD50K, que têm licença própria: só entraram os CC0 e CC BY. O custo de cada corte foi ajustado também com o HumTrans, que não entrou no treino.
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
- A faixa das seções (`studio/Sections.tsx`) mostra a música inteira; a régua e as faixas, embaixo dela, mostram a volta do loop em que a barra está. `useStudio.section` é a seção sob a barra. O painel `secao` muda uma seção por vez.
- A barra de tocar se arrasta na régua ou em qualquer faixa (`studio/Ruler.tsx`), com mouse, dedo ou setas. Enquanto a pessoa arrasta, só o desenho anda; ao soltar, `Engine.seek` leva a música. Perto de uma batida ela gruda, e um clique sem arrastar continua sendo da nota embaixo dela.
- Quem começa a tocar no meio de uma nota ouve o resto dela (`Timeline`).
- O projeto baixado (`.songdev`) é um JSON com `app` e `song`, a mesma música do `song.json`. O WAV também leva a música, em um trecho próprio, `SDev` (`audio/wav.ts`): tocadores o ignoram, e programas que regravam o arquivo o jogam fora. `studio/open.ts` lê os dois e manda para `POST /api/open`, que troca a música e deixa desfazer. Quem recebe um desses arquivos recebe as partes, com o traço do canto.
- Um botão que pode ficar indisponível usa `ui/Button.tsx`, para o foco não se perder.
- `node apps/web/test/e2e/smoke.cjs` passa por tudo em um navegador de verdade, com uma API de mentira. Com um nome no fim (`estudio`, `barra`, `secoes`, `timbres`, `abrir`, `canto`, `ruido`, `falar`, `voltas`, `correcao` ou `gravacoes`) roda só aquela parte.
