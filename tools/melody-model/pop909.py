"""Lê o POP909 (Music X Lab, licença MIT) como melodias em semicolcheias: uma lista de (passo, altura MIDI) por música.

Baixe antes: git clone https://github.com/music-x-lab/POP909-Dataset
"""

import bisect
import collections
import struct
from pathlib import Path


def _varint(data, i):
    value = 0
    while True:
        byte = data[i]
        i += 1
        value = value << 7 | byte & 127
        if byte < 128:
            return value, i


def _midi_tracks(path):
    """Notas (início, altura) de cada pista, pelo nome dela, e a função que leva um instante do arquivo a segundos."""
    data = path.read_bytes()
    division = struct.unpack(">H", data[12:14])[0]
    tracks, tempos, at = {}, [(0, 500_000)], 14
    while at < len(data):
        length = struct.unpack(">I", data[at + 4 : at + 8])[0]
        i, at = at + 8, at + 8 + length
        time, status, name, notes = 0, 0, "", []
        while i < at:
            delta, i = _varint(data, i)
            time += delta
            if data[i] & 128:
                status = data[i]
                i += 1
            if status == 0xFF:
                kind = data[i]
                size, i = _varint(data, i + 1)
                if kind == 0x03:
                    name = data[i : i + size].decode("latin1")
                elif kind == 0x51:
                    tempos.append((time, int.from_bytes(data[i : i + size], "big")))
                i += size
            elif status in (0xF0, 0xF7):
                size, i = _varint(data, i)
                i += size
            elif status >> 4 in (12, 13):
                i += 1
            else:
                if status >> 4 == 9 and data[i + 1]:
                    notes.append((time, data[i]))
                i += 2
        tracks[name.strip()] = sorted(notes)
    tempos.sort()

    def seconds(time):
        total, last, tempo = 0, 0, 500_000
        for start, value in tempos:
            if start >= time:
                break
            total += (start - last) * tempo
            last, tempo = start, value
        return (total + (time - last) * tempo) / 1e6 / division

    return tracks, seconds


def read_songs(folder):
    """Só músicas em quatro tempos. O passo 0 é o começo de um compasso."""
    songs = []
    for place in sorted(p for p in (Path(folder) / "POP909").iterdir() if p.is_dir()):
        tracks, seconds = _midi_tracks(place / f"{place.name}.mid")
        rows = [line.split() for line in (place / "beat_midi.txt").read_text().splitlines() if line.strip()]
        beats, strong = [float(r[0]) for r in rows], [i for i, r in enumerate(rows) if float(r[2]) > 0.5]
        bars = collections.Counter(b - a for a, b in zip(strong, strong[1:]))
        if len(strong) < 4 or bars.most_common(1)[0][0] != 4:
            continue
        first = collections.Counter(i % 4 for i in strong).most_common(1)[0][0]
        song = []
        for start, pitch in tracks.get("MELODY", []):
            now = seconds(start)
            i = bisect.bisect_right(beats, now) - 1
            if i < 0 or i + 1 >= len(beats):
                continue
            step = round((i - first + (now - beats[i]) / (beats[i + 1] - beats[i])) * 4)
            # Uma melodia tem uma nota por vez.
            if not song or step > song[-1][0]:
                song.append((step, pitch))
        if len(song) >= 12:
            songs.append(song)
    return songs
