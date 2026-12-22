# Contratos entre as partes

| Pasta | Pacote | O que faz |
|---|---|---|
| `packages/core` | `@songdev/core` | Modelo da música, funções que o Helium pode chamar, histórico e contrato HTTP. Sem rede, sem áudio. |
| `packages/listen` | `@songdev/listen` | Gravação vira notas ou batidas. Funções puras sobre `Float32Array`, iguais no navegador e no Node. |
| `apps/server` | `@songdev/server` | Guarda a música, chama o Gemini Helium e aplica as funções. Só escuta em `127.0.0.1`. |
| `apps/web` | `@songdev/web` | Tela, microfone, loop e instrumentos. |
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
