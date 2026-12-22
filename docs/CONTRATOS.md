# Contratos entre as partes

| Pasta | Pacote | O que faz |
|---|---|---|
| `packages/core` | `@songdev/core` | Modelo da música, funções que o Helium pode chamar, histórico e contrato HTTP. Sem rede, sem áudio. |
| `packages/listen` | `@songdev/listen` | Gravação vira notas ou batidas. Funções puras sobre `Float32Array`, iguais no navegador e no Node. |
| `apps/server` | `@songdev/server` | Guarda a música, chama o Gemini Helium e aplica as funções. Só escuta em `127.0.0.1`. |
| `apps/web` | `@songdev/web` | Tela, microfone, loop e instrumentos. |
| `tools/timbres` | `@songdev/timbres` | Monta os arquivos de `apps/web/public/timbres`. Só roda à mão. |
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
