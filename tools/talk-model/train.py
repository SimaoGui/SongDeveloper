"""Treina a rede que separa a fala do canto e escreve packages/listen/src/talk-weights.ts.

Uso, na raiz do projeto, com as gravações em <pasta>/fala/*.wav e <pasta>/canto/*.wav (veja o README desta pasta):
    npx tsx tools/talk-model/src/frames.ts <pasta> quadros.json
    pip install -r tools/talk-model/requirements.txt
    python tools/talk-model/train.py quadros.json

Leva menos de um minuto. A rede vê 20 medidas da altura e do volume, nunca o som, e tem 6 neurônios.
As medidas são as mesmas de packages/listen/src/talk.ts: quem mudar uma muda a outra.
"""

import json
import sys
from pathlib import Path

import numpy as np

HOP, REACHES, HIDDEN = 5, (35, 90), 6
SOUND, VOICED = 0.06, 0.04
WEIGHTS = Path(__file__).resolve().parents[2] / "packages/listen/src/talk-weights.ts"
rng = np.random.default_rng(1)


def average(value, counts, reach):
    """Média de `value` em volta de cada quadro, só onde `counts` é 1. NaN se nenhum conta."""
    n, i = len(counts), np.arange(0, len(counts), HOP)
    a, b = np.maximum(0, i - reach), np.minimum(n, i + reach + 1)
    total = np.concatenate([[0], np.cumsum(np.where(counts > 0, value, 0))])
    weight = np.concatenate([[0], np.cumsum(counts)])
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(weight[b] > weight[a], (total[b] - total[a]) / (weight[b] - weight[a]), np.nan)


def measures(hz, rms, notes):
    n, i = len(hz), np.arange(len(hz))
    loud = np.sort(rms)[round(0.95 * (n - 1))] + 1e-9
    active, voiced = (rms > loud * SOUND).astype(float), ((hz > 0) & (rms > loud * VOICED)).astype(float)
    midi = np.where(hz > 0, 69 + 12 * np.log2(np.maximum(hz, 1) / 440), 0)
    pitch, known = np.concatenate([[0], np.cumsum(midi * voiced)]), np.concatenate([[0], np.cumsum(voiced)])

    def level(a, b):
        a, b = np.clip(a, 0, n), np.clip(b, 0, n)
        count = known[b] - known[a]
        return np.where((count >= (b - a) * 0.6) & (count > 0), (pitch[b] - pitch[a]) / np.maximum(count, 1), np.nan)

    def change(reach):
        moved = np.where(voiced > 0, np.abs(level(i, i + reach) - level(i - reach, i)), np.nan)
        has = (~np.isnan(moved)).astype(float)
        return np.nan_to_num(moved), has

    (slow, has_slow), (fast, has_fast) = change(18), change(5)
    length, noted = np.zeros(n), np.zeros(n)
    for start, duration in notes:
        a, b = int(start * 100), min(n, int((start + duration) * 100) + 1)
        length[a:b], noted[a:b] = np.log(min(duration, 1.5) / 0.07), 1
    run, a = np.zeros(n), 0
    while a < n:
        b = a
        while b < n and voiced[b]:
            b += 1
        run[a:b] = np.log(min(max(b - a, 1), 200))
        a = max(b, a + 1)
    db, always = 20 * np.log10(np.maximum(rms, loud * 0.03) / loud), np.ones(n)
    columns = []
    for r in REACHES:
        volume, height = average(db, always, r), average(midi, voiced, r)
        columns += [
            average(voiced, active, r), average(slow < 0.25, has_slow, r), average(np.minimum(slow, 3), has_slow, r),
            average(np.minimum(fast, 1), has_fast, r), average(fast < 0.12, has_fast, r), average(length, noted, r), average(run, voiced, r),
            np.sqrt(np.maximum(0, average(db**2, always, r) - volume**2)) / 10, average(noted, active, r),
            np.sqrt(np.maximum(0, average(midi**2, voiced, r) - height**2)) / 4,
        ]
    return np.stack(columns, 1), average(active, always, 10)


def pair(clips):
    """Uma gravação de mentira: fala e canto em sequência, com uma pausa no meio, para a rede ver também as divisas."""
    hz, rms, notes, label, at = [], [], [], [], 0
    for kind in rng.permutation(["fala", "canto"]):
        clip = clips[kind][rng.integers(len(clips[kind]))]
        size, own = min(len(clip["hz"]), int(rng.uniform(150, 900))), np.array(clip["rms"])
        a = int(rng.integers(0, len(clip["hz"]) - size + 1))
        gap = int(rng.uniform(3, 90))
        hz += [clip["hz"][a:a + size], [0] * gap]
        rms += [own[a:a + size] / (np.quantile(own, 0.95) + 1e-9) * 10 ** rng.uniform(-0.25, 0.25), [0.001] * gap]
        notes += [(s - a / 100 + at / 100, d) for s, d in clip["notes"] if a <= s * 100 and (s + d) * 100 <= a + size]
        label += [np.full(size, kind == "canto", float), np.full(gap, np.nan)]
        at += size + gap
    return np.concatenate(hz), np.concatenate(rms), notes, np.concatenate(label)


def dataset(clips, pairs):
    whole = [(np.array(c["hz"]), np.array(c["rms"]), c["notes"], np.full(len(c["hz"]), kind == "canto", float)) for kind in clips for c in clips[kind]]
    inputs, labels = [], []
    for hz, rms, notes, label in whole + [pair(clips) for _ in range(pairs)]:
        if len(hz) < 60 or not (hz > 0).any():
            continue
        x, sound = measures(hz, rms, notes)
        y = label[::HOP]
        keep = (sound > 0.3) & ~np.isnan(y)
        inputs.append(x[keep])
        labels.append(y[keep])
    return np.concatenate(inputs), np.concatenate(labels)


def train(x, y, epochs=7, decay=3e-4):
    n = x.shape[1]
    p = [rng.normal(0, 1 / np.sqrt(n), (n, HIDDEN)), np.zeros(HIDDEN), rng.normal(0, 1 / np.sqrt(HIDDEN), HIDDEN), np.zeros(1)]
    m, v, t = [np.zeros_like(q) for q in p], [np.zeros_like(q) for q in p], 0
    weight = np.where(y == 1, 0.5 / (y == 1).mean(), 0.5 / (y == 0).mean())
    for epoch in range(epochs):
        rate, order = 0.004 * (1 - epoch / epochs) + 1e-4, rng.permutation(len(y))
        for a in range(0, len(y), 256):
            b = order[a:a + 256]
            seen = x[b] + rng.normal(0, 0.15, (len(b), n))
            hidden = np.tanh(seen @ p[0] + p[1])
            error = weight[b] * (1 / (1 + np.exp(-(hidden @ p[2] + p[3]))) - (y[b] * 0.96 + 0.02)) / len(b)
            back = np.outer(error, p[2]) * (1 - hidden**2)
            t += 1
            for k, g in enumerate([seen.T @ back + decay * p[0], back.sum(0), hidden.T @ error + decay * p[2], np.array([error.sum()])]):
                m[k], v[k] = 0.9 * m[k] + 0.1 * g, 0.999 * v[k] + 0.001 * g * g
                p[k] -= rate * (m[k] / (1 - 0.9**t)) / (np.sqrt(v[k] / (1 - 0.999**t)) + 1e-8)
    return p


def main():
    clips = {"fala": [], "canto": []}
    for path in sys.argv[1:]:
        for clip in json.loads(Path(path).read_text()):
            clips[clip["kind"]].append(clip)
    print({kind: f"{len(all)} gravações, {sum(len(c['hz']) for c in all) / 6000:.0f} min" for kind, all in clips.items()})
    x, y = dataset(clips, 500)
    center, scale = np.nanmean(x, 0), np.nanstd(x, 0)
    seen = np.clip(np.nan_to_num((x - center) / scale), -4, 4)
    into, bias, out, constant = train(seen, y)
    logit = np.tanh(seen @ into + bias) @ out + constant
    print(f"no treino: {(logit[y == 1] > 0).mean():.1%} do canto e {(logit[y == 0] < 0).mean():.1%} da fala, a cada 50 ms")
    row = lambda values: "[" + ", ".join(f"{value:.4g}" for value in values) + "]"
    lines = "\n".join(f"  {row([*into[:, h], bias[h]])}," for h in range(HIDDEN))
    WEIGHTS.write_text(f"""// Gerado por tools/talk-model/train.py. Não edite à mão.
export const CENTER: readonly number[] = {row(center)};
export const SCALE: readonly number[] = {row(scale)};
/** Uma linha por neurônio: o peso de cada medida e, no fim, a constante. */
export const HIDDEN: readonly (readonly number[])[] = [
{lines}
];
export const OUT: readonly number[] = {row([*out, *constant])};
""", encoding="utf-8")


if __name__ == "__main__":
    main()
