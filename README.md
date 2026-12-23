# SongDeveloper

Editor de músicas por voz. Você pede um instrumento falando, canta como ele deve soar, e a parte entra no loop que está tocando.

## Como rodar

Precisa do [Node.js](https://nodejs.org) 22 ou mais novo.

```
npm install
npm run dev
```

Abra http://127.0.0.1:5173 no Chrome ou no Edge e use fones de ouvido, para o microfone não gravar a música junto com a sua voz.

## Chave do Gemini

Sem chave, o programa funciona por texto com pedidos simples, e o canto já vira nota. Para falar com ele, crie uma chave em https://aistudio.google.com/apikey e coloque no arquivo `.env`:

```
GEMINI_API_KEY=sua-chave
```

Se o `.env` não existir, copie o `.env.example`. A chave fica só no seu computador; não a coloque em outro arquivo nem no Git.

## No celular

Dá para abrir no seu celular sem hospedar nada. O app continua no computador, e o celular chega até ele pelo [Tailscale](https://tailscale.com), uma rede privada só com os seus aparelhos.

1. Instale o Tailscale no computador e no celular e entre com a mesma conta nos dois.
2. No computador, rode `tailscale serve --bg 5173`. Na primeira vez, ele pede para ativar o HTTPS e mostra o link. No fim aparece o endereço, como `https://meu-pc.exemplo.ts.net`. O nome do computador passa a constar em um [registro público](https://tailscale.com/docs/how-to/set-up-https-certificates) de certificados, mas só os seus aparelhos conseguem abrir o endereço.
3. Coloque esse endereço no arquivo `.env` e rode `npm run dev` de novo:

```
SONGDEV_PRIVATE_HOST=meu-pc.exemplo.ts.net
```

4. Com o Tailscale ligado no celular, abra o endereço no navegador.

O computador precisa ficar ligado, com o app aberto. A música é a mesma nos dois. Para parar, rode `tailscale serve reset`. Não use `tailscale funnel`: ele abre o endereço para a internet inteira.

## Ruído

O microfone passa por um supressor de ruído que roda no próprio navegador, para ventilador, teclado e chuva não virarem nota. Ele é o [RNNoise](https://github.com/xiph/rnnoise), da Xiph.Org, sob licença BSD; o texto completo está em [RNNOISE.txt](apps/web/public/licencas/RNNOISE.txt). Dá para desligar em Ajustes.

## Timbres

Cada instrumento tem de quatro a oito timbres, como piano de bar, violão de aço ou bateria 808. Peça falando ou escrevendo (“deixa o baixo mais ácido”, “outro timbre no teclado”), ou escolha na faixa. As gravações vêm junto com o programa e não precisam de internet.

Elas são do [FluidR3 GM](https://github.com/gleitz/midi-js-soundfonts), de Frank Wen, em MP3 por Benjamin Gleitzman, sob a licença [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/us/), com adaptações. Os detalhes estão em [CREDITOS.txt](apps/web/public/timbres/CREDITOS.txt). Quem distribuir o programa precisa manter esse crédito.

## Baixar e abrir

Em **Baixar** há dois arquivos. O **projeto** (`.songdev`) guarda a música inteira para continuar editando depois, aqui ou em outro computador. O **WAV** é uma volta do loop, para ouvir ou usar em outro programa.

Para continuar, use **Abrir** ou solte o arquivo na tela. O WAV também serve, porque leva as partes junto, mas só enquanto outro programa não o regravar. Quem receber um desses arquivos consegue abrir as partes.

## Provas da Fase 0

1. Com o programa aberto, entre em http://127.0.0.1:5173/#/gravacoes e grave as melodias, as batidas e os pedidos.
2. Rode a avaliação, que gera `data/fase0-relatorio.md`:

```
npx tsx tools/phase0/src/evaluate.ts
```

As metas são 90% das notas, 80% das batidas e 90% dos pedidos.

## Comandos

| Comando | O que faz |
|---|---|
| `npm run dev` | Sobe o servidor e a tela |
| `npm test` | Roda os testes |
| `npm run timbres -- pasta` | Refaz os arquivos de som a partir de uma cópia do FluidR3; precisa do ffmpeg |
| `npm run check` | Verifica tipos, roda os testes e gera a versão final da tela |

O plano está em [PLANO.md](PLANO.md), e a divisão do código em [docs/CONTRATOS.md](docs/CONTRATOS.md).
