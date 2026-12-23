"""Monta as notas do coral a partir do canto de vinte pessoas do VocalSet (CC BY 4.0).

Uso: python coral.py PASTA_DO_VOCALSET PASTA_DE_SAIDA
A pasta do VocalSet tem os arquivos .parquet da coleção; veja o README desta pasta.

Cada nota junta várias pessoas: de cada uma sai um trecho firme, levado até a nota pedida, espalhado
no estéreo e com um pouco de atraso. Uma sala curta une as vozes, como em qualquer gravação de coral.
"""
import glob
import json
import os
import re
import subprocess
import sys
import wave
import zlib
from multiprocessing import Pool

import numpy as np
import pyarrow.parquet as pq

RATE = 48_000
SLOW = 16_000  # Para medir a altura basta isto.
HOP = SLOW // 100
SECONDS = 5.4
STEP = 3
FIRM = "straight|long_pp|long_forte|long_messa|slow_piano|slow_forte|sow_forte"

# Em que notas cada grupo canta, quantas vozes tem, e como: vogal e jeitos de cantar aceitos.
MEN, WOMEN = (46, 67), (58, 79)
CHOIRS = {
    "mixed_choir": {"vowel": "a", "how": FIRM, "groups": [("m", MEN, 9), ("f", WOMEN, 9)]},
    "women_choir": {"vowel": "a", "how": FIRM, "groups": [("f", WOMEN, 12)]},
    "men_choir": {"vowel": "a", "how": FIRM, "groups": [("m", MEN, 12)]},
    "uh_choir": {"vowel": "u", "how": "straight|long_pp|slow_piano|long_messa", "groups": [("m", MEN, 8), ("f", WOMEN, 8)]},
    "gospel_choir": {"vowel": "a", "how": "belt|slow_forte|sow_forte|long_forte|vibrato", "groups": [("m", MEN, 8), ("f", WOMEN, 8)]},
}


def decode(data, rate):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", "-", "-f", "f32le", "-ac", "1", "-ar", str(rate), "-"], input=data, capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)


def pitch(x):
    """Altura em semitons a cada 10 ms, pelo método YIN; nan onde não há voz."""
    window, longest = int(0.03 * SLOW), SLOW // 60
    count = (len(x) - window - longest) // HOP
    if count <= 0:
        return np.zeros(0)
    frames = x[np.arange(count)[:, None] * HOP + np.arange(window + longest)[None]]
    size = 2048
    echo = np.fft.irfft(np.fft.rfft(frames, size) * np.conj(np.fft.rfft(frames[:, :window], size)), size)[:, :longest]
    total = np.cumsum(np.pad(frames**2, ((0, 0), (1, 0))), 1)
    energy = total[:, window : window + longest] - total[:, :longest]
    gap = energy[:, :1] + energy - 2 * echo
    gap[:, 0] = 0
    even = gap * np.arange(longest) / np.maximum(np.cumsum(gap, 1), 1e-12)
    out = np.full(count, np.nan)
    first = SLOW // 1400
    for i, row in enumerate(even):
        low = np.where(row[first:] < 0.15)[0]
        if len(low) == 0:
            continue
        j = low[0] + first
        while j + 1 < longest and row[j + 1] < row[j]:
            j += 1
        bend = 0.0
        if 0 < j < longest - 1:
            bend = (row[j - 1] - row[j + 1]) / (2 * (row[j - 1] - 2 * row[j] + row[j + 1]) + 1e-12)
        out[i] = 69 + 12 * np.log2(SLOW / (j + bend) / 440)
    return out


def steady_parts(job):
    """Trechos em que a pessoa segura uma nota só."""
    name, data = job
    singer, how, vowel = re.match(r"([fm]\d+)_\s?(.+)_([a-z])\.wav$", name).groups()
    x = decode(data, SLOW)
    midi = pitch(x)
    if len(midi) == 0:
        return []
    loud = np.array([np.sqrt(np.mean(x[i * HOP : i * HOP + 3 * HOP] ** 2)) for i in range(len(midi))])
    around = [midi[max(0, i - 12) : i + 13] for i in range(len(midi))]
    middle = np.array([np.nanmedian(w) if np.isfinite(w).mean() > 0.6 else np.nan for w in around])
    out, i = [], 0
    while i < len(middle):
        if not np.isfinite(middle[i]):
            i += 1
            continue
        j = i + 1
        while j < len(middle) and np.isfinite(middle[j]) and abs(middle[j] - np.nanmedian(middle[i:j])) < 0.6 and loud[j] > loud[i:j].max() * 0.1:
            j += 1
        if j - i >= 75:
            note = midi[i:j]
            center = np.nanmedian(note)
            shake = float(np.nanstd(note - center))
            if shake < 0.75:
                out.append({"name": name, "singer": singer, "how": how, "vowel": vowel, "from": i, "to": j, "midi": float(center), "shake": shake, "curve": [round(float(v), 3) for v in note]})
        i = j
    return out


def files(folder, wanted):
    for path in sorted(glob.glob(os.path.join(folder, "*.parquet"))):
        for batch in pq.ParquetFile(path).iter_batches(64, columns=["audio"]):
            for audio in batch.column("audio").to_pylist():
                name = os.path.basename(audio["path"])
                if wanted(name):
                    yield name, audio["bytes"]


def sinc_read(x, at):
    """Lê `x` em posições quebradas, com 32 pontos de cada lado."""
    base = np.floor(at).astype(int)
    out = np.zeros(len(at))
    for k in range(-31, 33):
        place = base + k
        gap = at - place
        weight = np.sinc(gap) * (0.5 + 0.5 * np.cos(np.pi * np.clip(gap / 32, -1, 1)))
        good = (place >= 0) & (place < len(x))
        out[good] += x[place[good]] * weight[good]
    return out


def smooth(values, size):
    kernel = np.hanning(size + 2)[1:-1]
    return np.convolve(np.pad(values, size, mode="edge"), kernel / kernel.sum(), "same")[size:-size]


def tuned(x, part, target):
    """O trecho na nota pedida, sem a deriva lenta de altura e de volume. O vibrato fica."""
    piece = x[part["from"] * 480 : part["to"] * 480]
    curve = np.array(part["curve"])
    center = part["midi"]
    known = np.isfinite(curve) & (np.abs(curve - center) < 1.2)
    curve = np.interp(np.arange(len(curve)), np.where(known)[0], curve[known])
    # Uma janela de um terço de segundo passa por cima de duas voltas de vibrato.
    drift = np.interp(np.arange(len(piece)) / 480, np.arange(len(curve)), smooth(curve, 33))
    speed = 2 ** ((target - drift) / 12)
    clock = np.concatenate([[0], np.cumsum(1 / speed)])
    count = int(clock[-1]) - 1
    out = sinc_read(piece, np.interp(np.arange(count), clock, np.arange(len(clock))))
    level = np.sqrt(smooth(out**2, 9600)) + 1e-9
    edge = int(0.03 * RATE)
    return (out / level)[edge:-edge]


def held(x, seconds, rnd):
    """Continua a voz por mais tempo: volta a um ponto parecido, com as duas pontas misturadas."""
    fade = int(0.07 * RATE)
    need = int(seconds * RATE)
    out = x.copy()
    ramp = 0.5 - 0.5 * np.cos(np.pi * np.arange(fade) / fade)
    while len(out) < need:
        tail = out[-fade:]
        first = int(rnd.uniform(0.05, 0.35) * (len(x) - 3 * fade))
        place = x[first : first + fade * 2 + 2400]
        match = np.correlate(place, tail, "valid")
        power = np.convolve(place**2, np.ones(fade), "valid")
        best = first + int(np.argmax(match / np.sqrt(power + 1e-9)))
        out = np.concatenate([out[:-fade], tail * np.sqrt(1 - ramp**2) * 0.5 + tail * (1 - ramp) * 0.5 + x[best : best + fade] * (np.sqrt(1 - (1 - ramp) ** 2) * 0.5 + ramp * 0.5), x[best + fade :]])
    return out[:need]


def hall(stereo, rnd):
    """Uma sala de um segundo, mais escura que a voz."""
    size = int(1.3 * RATE)
    time = np.arange(size) / RATE
    out = []
    for channel in stereo:
        tail = rnd.standard_normal(size) * np.exp(-time / 0.19) * (time > 0.012)
        spectrum = np.fft.rfft(tail)
        hz = np.fft.rfftfreq(size, 1 / RATE)
        tail = np.fft.irfft(spectrum / np.sqrt(1 + (hz / 3200) ** 2) * (hz / 180) / np.sqrt(1 + (hz / 180) ** 2), size)
        tail /= np.sqrt(np.sum(tail**2))
        wet = np.fft.irfft(np.fft.rfft(channel, len(channel) + size) * np.fft.rfft(tail, len(channel) + size))[: len(channel)]
        out.append(channel + 0.55 * wet)
    return np.array(out)


def pick(parts, target, count, rnd):
    """Uma lista de trechos com o maior número possível de pessoas diferentes, perto da nota e firmes."""
    near = [p for p in parts if abs(p["midi"] - target) <= 3.6]
    cost = lambda p: abs(p["midi"] - target) + 2.2 * p["shake"] - 0.35 * min(3, (p["to"] - p["from"]) / 100) + rnd.uniform(0, 0.25)
    by = {}
    for p in sorted(near, key=cost):
        by.setdefault(p["singer"], []).append(p)
    chosen, turn = [], 0
    while len(chosen) < count and any(len(v) > turn for v in by.values()):
        chosen += [v[turn] for v in by.values() if len(v) > turn]
        turn += 1
    return chosen[:count]


SOUNDS = {}


def sing(job):
    out, choir, target, chosen = job
    rnd = np.random.default_rng(zlib.crc32(f"{choir}{target}".encode()))
    total = np.zeros((2, int(SECONDS * RATE)))
    order = rnd.permutation(len(chosen))
    for i, part in enumerate(chosen):
        x = decode(SOUNDS[part["name"]], RATE)
        voice = held(tuned(x, part, target + rnd.normal(0, 0.045)), SECONDS, rnd)
        late = int(rnd.uniform(0, 0.045) * RATE)
        rise = int(rnd.uniform(0.05, 0.11) * RATE)
        voice[:rise] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(rise) / rise)
        voice = np.concatenate([np.zeros(late), voice])[: total.shape[1]]
        side = 0.75 * (2 * order[i] / max(1, len(chosen) - 1) - 1)
        angle = (side + 1) * np.pi / 4
        total += np.outer([np.cos(angle), np.sin(angle)], voice) * 10 ** (rnd.uniform(-1.5, 1.5) / 20)
    total = hall(total, rnd)
    total *= 0.5 / np.abs(total).max()
    with wave.open(os.path.join(out, choir, f"{target}.wav"), "wb") as file:
        file.setnchannels(2)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes((np.clip(total.T, -1, 1) * 32767).astype("<i2").tobytes())
    people = len({p["singer"] for p in chosen})
    return f"{choir} {target}: {len(chosen)} vozes de {people} pessoas, distância média {np.mean([abs(p['midi'] - target) for p in chosen]):.1f} semitons"


def main():
    folder, out = sys.argv[1:3]
    os.makedirs(out, exist_ok=True)
    used = "|".join(sorted({c["how"] for c in CHOIRS.values()}))
    wanted = re.compile(rf"^[fm]\d+_.*({used}).*_[au]\.wav$")
    index = os.path.join(out, "trechos.json")
    if os.path.exists(index):
        with open(index) as file:
            parts = json.load(file)
    else:
        with Pool() as pool:
            parts = [p for found in pool.imap(steady_parts, files(folder, wanted.match), 4) for p in found]
        with open(index, "w") as file:
            json.dump(parts, file)
    print(f"{len(parts)} trechos firmes")
    jobs = []
    for choir, about in CHOIRS.items():
        os.makedirs(os.path.join(out, choir), exist_ok=True)
        low, high = min(g[1][0] for g in about["groups"]), max(g[1][1] for g in about["groups"])
        for target in range(low, high + 1, STEP):
            rnd = np.random.default_rng(target)
            chosen = []
            for sex, (first, last), count in about["groups"]:
                if first <= target <= last:
                    mine = [p for p in parts if p["singer"][0] == sex and p["vowel"] == about["vowel"] and re.search(about["how"], p["how"])]
                    chosen += pick(mine, target, count, rnd)
            jobs.append((out, choir, target, chosen))
    needed = {p["name"] for job in jobs for p in job[3]}
    SOUNDS.update(files(folder, needed.__contains__))
    with Pool() as pool:
        for line in pool.imap(sing, jobs):
            print(line, flush=True)


if __name__ == "__main__":
    main()
