# Plano do SongDeveloper: estúdio de música por voz

22 de dezembro de 2026 · SimãoGui

## Resumo

O produto é um estúdio em que a pessoa monta a música falando e cantando. Ela pede um instrumento, cantarola a parte dele e ouve essa parte entrar no loop. Depois repete com o próximo.

O vídeo de referência parece ser a demonstração “disco” do Gemini Helium. Segundo uma [análise independente](https://github.com/DingoOz/helium-3d-composer-studio/blob/main/helium-disco-demo.md), o som ali vem de notas MIDI, sintetizadores em Python e efeitos de código aberto, sem menção a um modelo que gera áudio. O canto vira nota, com altura em Hz, duração e posição no compasso, e o Helium escolhe a função a executar. O Google não publicou o código.

Por isso, o plano tem dois níveis:

- **Notas e instrumentos, na hora:** o navegador mede a altura da voz, transforma em notas e toca no instrumento pedido. Corrigir uma nota ou trocar o teclado por um órgão não gera áudio por IA.
- **Lyria 4, no acabamento:** com a música montada, ele pode trocar um som por outro mais realista ou acrescentar uma camada. Cada passagem [custa US$ 0,10](https://aistudio.google.com/docs/models/lyria-4).

O Lyria RealTime, base da especificação original, [foi desligado pelo Google em 15 de dezembro de 2026](https://aistudio.google.com/api-reference/live-music), sem substituto direto em tempo real.

## Análise da especificação atual

A base de engenharia é boa e deve ficar: chaves de API só no servidor, um único estado musical para voz e botões, e falha do agente que nunca interrompe o som. O que precisa mudar:

| Ponto da especificação | Situação | O que fazer |
| --- | --- | --- |
| Lyria RealTime como motor de áudio | Desligado. As sessões [falham na conexão](https://aistudio.google.com/api-reference/live-music) | Notas tocadas por instrumentos no navegador, com o Lyria 4 no acabamento |
| Gemini Helium como orquestrador | [Disponível](https://aistudio.google.com/docs/whats-new-gemini-helium) desde 18/12/2026 como `gemini-helium`. [Aceita áudio](https://deepmind.google/models/model-cards/gemini-helium/), chama funções e tem nível de raciocínio `minimal` | Manter. Não enviar `temperature`, `top_p` nem `top_k`, que o guia manda remover |
| Voz | Só serve para dar ordens. Cantar uma melodia não tem efeito | Captar notas do canto e batidas feitas com a boca |
| “Editar” música | Só muda parâmetros de um fluxo contínuo. Não há música salva, seções nem exportação | Projeto com partes, notas, versões e exportação em MIDI e WAV |
| Backend em Rust | A razão era repassar áudio contínuo. Agora o servidor só chama APIs e guarda o projeto | TypeScript, que tem [SDK oficial do Gemini](https://ai.google.dev/gemini-api/docs/libraries). Rust não tem |
| Plano de implementação | Não mede latência, custo nem acerto dos comandos | Começar por provas técnicas com critério de aprovação |

## Como a música é montada

1. A pessoa pede: “quero um teclado base, com arpejo, dedilhando assim”, e canta a melodia.
2. O detector mede a altura da voz em Hz e a converte em nota. Por exemplo, 220 Hz é um Lá.
3. O Helium recebe a fala e a lista de notas, entende “teclado”, “base” e “arpejo” e chama a função que cria a parte.
4. As notas são ajustadas ao compasso e ao tom, e o teclado entra na volta seguinte do loop.
5. A pessoa corrige falando: “a última nota mais aguda”, “mais rápido”.
6. O processo se repete com baixo, bateria feita com a boca, melodia e o que mais ela quiser.

Exemplos de pedidos:

| Fala | O que acontece |
| --- | --- |
| “Teclado base, dedilhando assim: tan-tan-tan” | Nova parte com as notas cantadas, em arpejo |
| “Bateria assim: tum-tá-tum-tum-tá” | Bumbo e caixa nos tempos feitos com a boca |
| “Um baixo acompanhando o teclado” | O Helium escreve o baixo a partir dos acordes do teclado |
| “A última nota mais aguda” | Muda uma nota |
| “Troca o teclado por um órgão” | Mesmas notas, outro instrumento |
| “Tira a bateria” | Silencia a parte |
| “Desfaz” | Volta à versão anterior |
| “Deixa o teclado com som de piano de verdade” | Vai para o Lyria 4, e a música continua tocando enquanto ele gera |

## Melhorias propostas

Em ordem de prioridade:

1. **Medir a nota com um detector, não com o Helium.** Um algoritmo local é mais previsível para medir frequência. O `pitchy` roda no navegador e, segundo [um comparativo](https://github.com/Marcowich0/OpenStar/issues/5), analisa cada janela de 43 ms em 0,08 ms. Se errar muito, o [SwiftF0](https://github.com/lars76/pitch-benchmark), líder em um teste com 19 detectores, é a alternativa.
2. **Separar fala de canto.** A primeira versão usa dois botões, um para falar e outro para cantar. A separação automática na mesma frase, como no vídeo, vem na última fase.
3. **Ajustar ao compasso sem perder o balanço.** A força do ajuste é regulável, para a música não soar mecânica.
4. **Calibrar a batida com a boca.** A pessoa grava cinco amostras de bumbo, caixa e chimbal. Um [projeto aberto](https://github.com/Frozen-In-Flames/beatboxing-to-midi) relata 60% de acerto sem calibração e 75% com ela.
5. **Mostrar as notas captadas.** Ver a nota e o valor em Hz na tela deixa claro o que corrigir.
6. **Começar com poucos instrumentos bons.** A análise do vídeo cita horas de tentativa e erro para acertar acordes e sons.
7. **Exportar MIDI e WAV.** Assim a música pode continuar em qualquer programa de produção.

## Arquitetura revisada

```mermaid
flowchart LR
  subgraph N["Navegador (React)"]
    MIC["Microfone"]
    DET["Detector de notas"]
    INS["Instrumentos"]
  end
  subgraph S["Servidor (TypeScript)"]
    ORQ["Orquestrador"]
    PROJ["Projeto salvo"]
    ACA["Acabamento"]
  end
  subgraph IA["Serviços de IA"]
    HEL["Gemini Helium"]
    LYR["Lyria 4 (opcional)"]
  end
  MIC -->|fala| ORQ
  MIC -->|canto| DET
  DET ==>|notas| ORQ
  ORQ -->|áudio| HEL
  HEL -->|funções| ORQ
  ORQ ==>|nova parte| PROJ
  PROJ ==>|toca| INS
  PROJ -.->|mix| ACA
  ACA -.->|mix| LYR
  LYR -.->|som novo| ACA
  ACA -.->|som novo| PROJ
```

O caminho destacado trabalha só com notas, por isso responde rápido e custa apenas a chamada ao Helium. O caminho tracejado é opcional: envia a mix instrumental ao Lyria 4 e guarda o resultado como uma versão nova.

A reprodução usa um motor próprio sobre o Web Audio do navegador, que cuida de tempo e loop e gera os sons. Cada instrumento tem vários timbres: parte é calculada ali mesmo, e parte usa gravações do [FluidR3 GM](https://github.com/gleitz/midi-js-soundfonts), que vêm com o programa e tocam sem internet.

Funções que o Helium pode chamar:

| Função | O que faz |
| --- | --- |
| `add_part` | Cria uma parte com notas cantadas, batidas da boca ou notas escritas pelo Helium |
| `edit_notes` | Muda altura, duração, ritmo ou desenho, como transformar acorde em arpejo |
| `set_instrument` | Troca o instrumento e mantém as notas |
| `mix_part` | Volume, mudo, solo e efeitos |
| `set_song` | BPM, tom, tamanho do loop e seções |
| `transport` | Tocar, pausar, repetir, ir para uma seção |
| `history` | Desfazer, refazer, comparar versões |
| `ask_user` | Pergunta curta quando o pedido é ambíguo |
| `export_project` | MIDI, WAV da música ou de cada parte |
| `finish_with_lyria` | Troca um som ou acrescenta uma camada no Lyria 4 |

Exemplo do estado da música, que vai junto com cada fala:

```json
{
  "bpm": 118,
  "key": "A_MINOR",
  "loop_bars": 4,
  "parts": [
    {
      "id": "teclado-base",
      "instrument": "electric_piano",
      "source": "canto",
      "volume_db": -4,
      "notes": [
        { "pitch": "A3", "start_beat": 0, "beats": 0.5, "sung_hz": 219.4 },
        { "pitch": "C4", "start_beat": 0.5, "beats": 0.5, "sung_hz": 262.8 }
      ]
    }
  ]
}
```

## Plano por fases

A Fase 0 vem antes de qualquer tela, porque decide se a voz vira nota com precisão suficiente. As metas são propostas deste plano, não números publicados pelos fornecedores.

| Fase | Entrega | Pronto quando |
| --- | --- | --- |
| 0. Provas técnicas | Teste com gravações reais: 10 melodias cantaroladas, 10 batidas com a boca e 40 pedidos falados. Teste de acabamento no Lyria 4 | 90% das notas, 80% das batidas e 90% dos pedidos saem certos |
| 1. Loop e instrumentos | Metrônomo, loop de 4 compassos, teclado, baixo e bateria, com partes pedidas por texto | Três partes tocam juntas por 10 minutos sem perder a sincronia |
| 2. Cantar para criar | Botões de falar e cantar, notas e batidas da voz, arpejo, correções, desfazer | A melodia cantada fica pronta no teclado até 3 s depois do fim do canto |
| 3. Música completa | Seções, estilos, mixagem por voz, versões, exportação em MIDI e WAV | Uma pessoa monta uma música de 2 minutos com 5 instrumentos usando a voz |
| 4. Acabamento com Lyria 4 | Troca de som, camada nova, limite de gasto | A música não para durante a geração, e uma falha mantém a versão atual |
| 5. Mãos livres, em dupla | Microfone aberto com [Gemini 4 Live](https://straitly.ai/news/gemini-4-live) e separação automática entre fala e canto | Duas pessoas montam uma música sem tocar no computador, como no vídeo |

Andamento em 22 de dezembro de 2026:

- **Fase 0:** a página de gravação e o avaliador estão prontos. Faltam a chave do Gemini e as gravações de voz. Em um teste com cantores profissionais, o detector acertou 92% a 93% dos nomes de nota no conjunto todo, mas só 81% na única música do teste. A meta é 90%.
- **Fase 1:** pronta para uso, com dez instrumentos. A sincronia por 10 minutos foi verificada em simulação, não em uso contínuo.
- **Fase 2:** cantar, fazer a batida com a boca, corrigir notas e desfazer já funcionam em primeira versão. Falar com o Helium espera a chave.

A Fase 2 já entrega a experiência principal do vídeo. A Fase 5 cumpre o objetivo “apenas por voz” por completo, e fica no fim porque microfone aberto exige lidar com eco, conversa que não é pedido e duas vozes ao mesmo tempo.

Dois projetos abertos servem de referência. O [helium-3d-composer-studio](https://github.com/DingoOz/helium-3d-composer-studio) recria a demonstração do Google e mostra como organizar as funções, mas se declara uma versão alfa inicial. O [Humbox](https://github.com/llamaboi55/humbox) transforma canto e batida em instrumentos no navegador, sem IA de linguagem.

O fluxo infinito gerado por IA fica fora do plano. A alternativa aberta do Google, o [Magenta RealTime](https://magenta.github.io/magenta-realtime/installation.html), só roda em tempo real oficialmente em Macs com Apple Silicon.

## Custos e riscos

Uma sessão de 30 minutos custa cerca de US$ 1,44, ou US$ 0,94 sem o acabamento. Captar notas e tocar instrumentos não custa nada, porque roda no navegador.

| Item | Preço | Uso estimado na sessão | Custo |
| --- | --- | --- | --- |
| [Gemini Helium](https://aistudio.google.com/docs/pricing) | US$ 1,50 por milhão de tokens de entrada e US$ 7,50 de saída | 60 pedidos, com 7.900 tokens de entrada e 500 de saída cada | US$ 0,94 |
| [Lyria 4](https://aistudio.google.com/docs/models/lyria-4) | US$ 0,10 por geração ou edição, sem camada gratuita | 5 acabamentos | US$ 0,50 |

O Helium tem camada gratuita, suficiente para começar os testes. Nela, o Google [pode usar o conteúdo enviado para melhorar seus produtos](https://ai.google.dev/gemini-api/terms).

| Risco | Como tratar |
| --- | --- |
| O loop vaza das caixas e confunde o detector | Usar fone para cantar e baixar o loop durante a captação |
| O atraso do microfone desloca as notas no compasso | Calibrar uma vez por computador e descontar o atraso |
| A nota sai na oitava errada ou desafinada | Ajustar ao tom, mostrar a nota na tela e corrigir por voz |
| A batida com a boca é confundida | Calibrar com amostras da pessoa ou pedir o ritmo por estilo, como “bateria de disco” |
| Os instrumentos soam simples demais | Escolher poucos sons bons e usar o Lyria 4 no acabamento |
| O Lyria 4 muda a melodia ou demora | O Google não informa o tempo nem garante a melodia intacta. Medir na Fase 0 e sempre guardar a versão original |
| As gravações dos instrumentos têm licença CC BY 3.0, que exige crédito | Manter o crédito nos Ajustes e no arquivo que acompanha os sons |

Sobre uso comercial, o Google [não reivindica a propriedade do que é gerado](https://ai.google.dev/gemini-api/terms), mas os termos não falam de música. Uma [pergunta sobre monetização no YouTube](https://discuss.ai.google.dev/t/commercial-use-and-youtube-publishing-rights-for-lyria-3-5-music-generated-via-paid-gemini-api/189157) feita no fórum oficial aparecia sem resposta. Todo áudio do Lyria 4 sai com marca d’água SynthID, e a API só pode ser usada em aplicativos para maiores de 18 anos.

## Decisões

- **Produto:** decidido em 22 de dezembro de 2026, editor de músicas por voz, montado instrumento por instrumento como no vídeo.
- **Lyria 4:** entra no acabamento, e não na criação de cada parte, porque não responde na hora.
- **Backend:** TypeScript, como o plano recomendava.
- **Uso:** em aberto, pessoal ou comercial. A resposta define o cuidado com a licença dos instrumentos e a necessidade de consultar um advogado sobre direitos.

## Fontes

Consultadas em 22 de dezembro de 2026:

- [Análise da demonstração “disco” do Helium](https://github.com/DingoOz/helium-3d-composer-studio/blob/main/helium-disco-demo.md) (comunidade, não é do Google)
- [Referência da Live Music API, com o aviso de desligamento](https://aistudio.google.com/api-reference/live-music) (Google)
- [Lyria 4: capacidades, limites e preço](https://aistudio.google.com/docs/models/lyria-4) (Google)
- [Gemini Helium: guia](https://aistudio.google.com/docs/whats-new-gemini-helium) e [ficha do modelo](https://deepmind.google/models/model-cards/gemini-helium/) (Google)
- [Preços da API do Gemini](https://aistudio.google.com/docs/pricing) e [termos adicionais](https://ai.google.dev/gemini-api/terms) (Google)
- [SDKs oficiais do Gemini](https://ai.google.dev/gemini-api/docs/libraries) (Google, cópia de novembro)
- [Gemini 4 Live: preço e limites](https://straitly.ai/news/gemini-4-live) (terceiro)
- [Comparativo de detectores de altura no navegador](https://github.com/Marcowich0/OpenStar/issues/5) e [teste com 19 detectores](https://github.com/lars76/pitch-benchmark) (comunidade)
- [Beatboxing to MIDI](https://github.com/Frozen-In-Flames/beatboxing-to-midi) e [Humbox](https://github.com/llamaboi55/humbox) (código aberto, números declarados pelos autores)
- [MIDI.js Soundfonts](https://github.com/gleitz/midi-js-soundfonts), com o FluidR3 GM (CC BY 3.0)
- [Instalação do Magenta RealTime](https://magenta.github.io/magenta-realtime/installation.html) (Google)
