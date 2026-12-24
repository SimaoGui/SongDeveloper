# Rede que separa fala e canto

Escreve `packages/listen/src/talk-weights.ts`. Só é preciso rodar para mudar a rede. O que ela faz e quanto acerta está em `docs/CONTRATOS.md`.

As gravações não ficam no repositório. Ponha arquivos WAV mono, PCM de 16 bits e 48 kHz, de até 15 segundos, em duas pastas:

- `fala/`: 326 trechos em português do [Multilingual LibriSpeech](https://huggingface.co/datasets/facebook/multilingual_librispeech) (conjunto `dev`) e do [FLEURS](https://huggingface.co/datasets/google/fleurs) (`pt_br`, `dev`), e 10 do VocalSet (`*_row_spoken`), de cantores que não estão no teste.
- `canto/`: 248 do [VocalSet](https://zenodo.org/records/1193957), sem trinado, sussurro e efeitos, de 14 dos 20 cantores, e 223 do [FSD50K](https://zenodo.org/records/4060432) com o rótulo de canto, só as licenças CC0 e CC BY, sem coro, garganta, robô e efeitos. Entre elas estão 59 da série "Bad Singer", de sergeeo, gente que canta mal de propósito.

Depois, na raiz do projeto:

```sh
npx tsx tools/talk-model/src/frames.ts <pasta> quadros.json
pip install -r tools/talk-model/requirements.txt
python tools/talk-model/train.py quadros.json
```

VocalSet: Wilkins, Seetharaman, Wahl e Pardo. FLEURS: Google. Multilingual LibriSpeech: Meta, com leituras do LibriVox. FSD50K: Fonseca e outros, com sons do Freesound. As três primeiras e o conjunto do FSD50K são CC BY 4.0.
