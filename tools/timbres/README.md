# Gravações dos timbres

Escreve os arquivos de `apps/web/public/timbres`. Só é preciso rodar para mudar um timbre: instalar e usar o app não passa por aqui.

As coleções ficam lado a lado em uma pasta fora do repositório, cada uma com o nome que `REPOS`, em `src/sources.ts`, dá para ela:

```sh
mkdir colecoes && cd colecoes
for url in gleitz/midi-js-soundfonts sgossner/VSCO-2-CE sgossner/VCSL sfzinstruments/{MTG.SoloSax,jlearman.jRhodes3c,GregSullivan.E-Pianos,karoryfer-bigcat.cello,karoryfer.shinyguitar,karoryfer.black-and-green-guitars,karoryfer.growlybass,dsmolken.double-bass,virtuosity_drums,karoryfer.big-rusty-drums}; do
  git clone --depth 1 "https://github.com/$url"
done
```

O coral é montado antes, a partir do [VocalSet](https://huggingface.co/datasets/DynamicSuperb/VocalSet), com os arquivos `.parquet` dele em uma pasta:

```sh
pip install -r tools/timbres/requirements.txt
python tools/timbres/coral.py vocalset colecoes/coral
```

Depois, na raiz do projeto e com o ffmpeg instalado:

```sh
npm run timbres -- colecoes            # todos
npm run timbres -- colecoes alto_sax   # só um
node tools/timbres/src/waves.cjs       # as ondas desenhadas na tela
node tools/timbres/src/levels.cjs      # confere volume e afinação de cada timbre no navegador
```

## O que acontece com cada nota

- Fica cerca de uma nota a cada três semitons. As do meio saem da vizinha, tocada um pouco mais rápido ou mais devagar.
- O nome do arquivo diz a nota, e `centsOff` mede o quanto ela está fora, para o app corrigir ao tocar.
- Sopro, arco e voz ganham um trecho que se repete, escolhido onde a onda do fim se parece com a do começo. Som que decai fica inteiro, com o fim apagando.
- Nos naipes (`together`), cada camada é levada até a mesma nota, posta no seu lugar no estéreo e somada.

## As baterias

`src/drums.ts` diz os microfones e as gravações de cada peça: três forças, com três gravações de cada uma. Os microfones são somados, os ataques que estourariam a mistura são abaixados, e cada batida ganha o volume da peça calculada que ela substitui. `npm run timbres -- colecoes rock_kit` refaz só esse arquivo.

## Licenças

O repositório é aberto, então só entra gravação que possa ser redistribuída: CC0 ou CC BY. Nada de NC, ND ou licença de amostras. Cada fonte nova precisa de uma entrada em `apps/web/public/timbres/CREDITOS.txt`.
