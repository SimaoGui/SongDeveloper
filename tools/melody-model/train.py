"""Treina a rede que sabe o que é uma melodia comum e escreve packages/listen/src/melody/weights.ts.

Uso, na raiz do projeto:
    git clone https://github.com/music-x-lab/POP909-Dataset ../POP909-Dataset
    pip install -r tools/melody-model/requirements.txt
    python tools/melody-model/train.py ../POP909-Dataset

Leva uns dois minutos em um processador comum. Só é preciso rodar para mudar a rede.

A rede é uma GRU pequena. A cada nota ela diz quanto tempo costuma passar até a próxima e, sabendo esse tempo, qual
intervalo costuma vir. Ela vê só intervalos, tempos e o lugar no compasso: vale em qualquer tom.
"""

import argparse
import base64
import time
from pathlib import Path

import jax
import jax.numpy as jnp
import numpy as np
import optax

from pop909 import read_songs

HIDDEN, MIDDLE, LENGTH = 64, 64, 48
INTERVALS, STEPS, PLACES = 27, 17, 16  # de -13 a +13 semitons, de 1 a 17 semicolcheias e o lugar no compasso
WEIGHTS = Path(__file__).resolve().parents[2] / "packages/listen/src/melody/weights.ts"


def examples(songs, count, rng):
    """Entrada de cada nota: o intervalo e o tempo que levaram até ela, e onde ela caiu. Alvo: os da próxima."""
    seen, wanted = np.zeros((count, LENGTH, 3), int), np.zeros((count, LENGTH, 3), int)
    valid = np.zeros((count, LENGTH), np.float32)
    for row in range(count):
        song = songs[rng.integers(len(songs))]
        start = rng.integers(0, len(song) - 11)
        steps, pitches = np.array(song[start : start + LENGTH + 1]).T
        # Quem canta nem sempre começa no compasso certo.
        if rng.random() < 0.15:
            steps = steps + 8
        # A mesma melodia, escrita no dobro ou na metade do andamento.
        speed = rng.random()
        if speed < 0.2:
            steps = steps * 2
        elif speed < 0.3 and (np.diff(steps) >= 2).all():
            steps = steps // 2
        intervals, waits = np.clip(np.diff(pitches), -13, 13) + 13, np.clip(np.diff(steps), 1, STEPS) - 1
        n = len(intervals)
        seen[row, 0] = INTERVALS, STEPS, steps[0] % PLACES
        seen[row, 1:n] = np.stack([intervals[:-1], waits[:-1], steps[1:-1] % PLACES], -1)
        wanted[row, :n] = np.stack([waits, intervals, steps[1:] % PLACES], -1)
        valid[row, :n] = 1
    return seen, wanted, valid


def start_weights(key):
    keys = iter(jax.random.split(key, 12))

    def table(rows, columns):
        return jax.random.normal(next(keys), (rows, columns)) * 0.3

    def layer(rows, columns, size=1.0):
        return jax.random.normal(next(keys), (rows, columns)) / np.sqrt(rows) * size

    return dict(
        intervalIn=table(INTERVALS + 1, 20), stepIn=table(STEPS + 1, 8), placeIn=table(PLACES, 8),
        input=layer(36, 3 * HIDDEN), memory=layer(HIDDEN, 3 * HIDDEN), gateBias=jnp.zeros((1, 3 * HIDDEN)),
        toStep=layer(HIDDEN, STEPS, 0.1), stepPlace=jnp.zeros((PLACES, STEPS)), stepBias=jnp.zeros((1, STEPS)),
        toMiddle=layer(HIDDEN, MIDDLE), middleStep=table(STEPS, MIDDLE), middlePlace=table(PLACES, MIDDLE), middleBias=jnp.zeros((1, MIDDLE)),
        toInterval=layer(MIDDLE, INTERVALS, 0.1), intervalBias=jnp.zeros((1, INTERVALS)),
    )


def predict(w, seen, wanted, drop=None):
    """A mesma conta de packages/listen/src/melody/network.ts."""
    entry = jnp.concatenate([w["intervalIn"][seen[..., 0]], w["stepIn"][seen[..., 1]], w["placeIn"][seen[..., 2]]], -1) @ w["input"] + w["gateBias"]
    reset_h, keep_h, fresh_h = jnp.split(w["memory"], 3, -1)

    def cell(state, now):
        reset, keep, fresh = jnp.split(now, 3, -1)
        reset, keep = jax.nn.sigmoid(reset + state @ reset_h), jax.nn.sigmoid(keep + state @ keep_h)
        state = keep * state + (1 - keep) * jnp.tanh(fresh + (reset * state) @ fresh_h)
        return state, state

    states = jax.lax.scan(cell, jnp.zeros((seen.shape[0], HIDDEN)), entry.transpose(1, 0, 2))[1].transpose(1, 0, 2)
    if drop is not None:
        states = states * jax.random.bernoulli(drop, 0.65, states.shape) / 0.65
    waits = jax.nn.log_softmax(states @ w["toStep"] + w["stepPlace"][seen[..., 2]] + w["stepBias"])
    middle = jnp.tanh(states @ w["toMiddle"] + w["middleStep"][wanted[..., 0]] + w["middlePlace"][wanted[..., 2]] + w["middleBias"])
    return waits, jax.nn.log_softmax(middle @ w["toInterval"] + w["intervalBias"])


def cost(w, batch, drop=None, soft=0.0):
    """Quanto a rede se surpreende, em média, com o tempo e com o intervalo de cada nota."""
    seen, wanted, valid = batch
    total = [
        ((1 - soft) * jnp.take_along_axis(guess, wanted[..., k, None], -1)[..., 0] + soft * guess.mean(-1)) * valid
        for k, guess in enumerate(predict(w, seen, wanted, drop))
    ]
    return jnp.array([-part.sum() for part in total]) / valid.sum()


def pack(weights):
    """Cada peso vira um byte. A diferença na resposta é menor que o acaso do treino."""
    lines = []
    for name, value in weights.items():
        value = np.asarray(value)
        scale = float(np.abs(value).max() / 127) or 1.0
        data = base64.b64encode(np.clip(np.round(value / scale), -127, 127).astype(np.int8).tobytes()).decode()
        lines.append(f'  {name}: {{ shape: [{value.shape[0]}, {value.shape[1]}], scale: {scale:.6g}, bytes: "{data}" }},')
    return "\n".join([
        "// Gerado por tools/melody-model/train.py. Não edite à mão.",
        "// Treinado só com as melodias do POP909 (Music X Lab, licença MIT): https://github.com/music-x-lab/POP909-Dataset",
        "interface Packed { shape: readonly [rows: number, columns: number]; scale: number; bytes: string }",
        "export const WEIGHTS = {", *lines, "} as const satisfies Record<string, Packed>;", "",
    ])


def main():
    options = argparse.ArgumentParser(description="Treina a rede de melodia com o POP909.")
    options.add_argument("pop909", help="pasta do POP909-Dataset")
    options.add_argument("--steps", type=int, default=3000)
    options.add_argument("--out", type=Path, default=WEIGHTS)
    chosen = options.parse_args()

    songs = read_songs(chosen.pop909)
    train, kept = [s for i, s in enumerate(songs) if i % 20], songs[::20]
    rng, test = np.random.default_rng(0), examples(kept, 256, np.random.default_rng(5))
    weights = start_weights(jax.random.PRNGKey(1))
    rate = optax.warmup_cosine_decay_schedule(0, 4e-3, 200, max(chosen.steps, 201), 1e-4)
    rule = optax.chain(optax.clip_by_global_norm(1.0), optax.adamw(rate, weight_decay=1e-3))
    state, key, began = rule.init(weights), jax.random.PRNGKey(2), time.time()

    @jax.jit
    def improve(weights, state, batch, drop):
        change = jax.grad(lambda w: cost(w, batch, drop, 0.04).sum())(weights)
        change, state = rule.update(change, state, weights)
        return optax.apply_updates(weights, change), state

    judge = jax.jit(cost)
    best, lowest = weights, np.inf
    print(f"{len(songs)} músicas, {sum(v.size for v in weights.values())} pesos")
    for step in range(1, chosen.steps + 1):
        key, drop = jax.random.split(key)
        weights, state = improve(weights, state, examples(train, 64, rng), drop)
        if step % 250 == 0 or step == chosen.steps:
            waits, intervals = (float(v) for v in judge(weights, test))
            if waits + intervals < lowest:
                best, lowest = weights, waits + intervals
            print(f"{step}: tempo {waits:.3f}, intervalo {intervals:.3f} ({time.time() - began:.0f} s)", flush=True)
    chosen.out.write_text(pack(best), encoding="utf-8")
    print(f"Pesos em {chosen.out}")


if __name__ == "__main__":
    main()
