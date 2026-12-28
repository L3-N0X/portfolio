#!/usr/bin/env python3
"""Renders the original eight house loops into archive/house-loops.

The site no longer uses them, see "Music" in the README.

    pip install numpy scipy
    python scripts/press-music.py <soundfont.sf3> [track ...]

Needs fluidsynth and ffmpeg. The loops use MuseScore_General (MIT licence).
Everything after the instruments is processed circularly, so each loop repeats
without a seam.
"""
import json, struct, subprocess, sys, tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from scipy.fft import irfft, next_fast_len, rfft, rfftfreq
from scipy.io import wavfile
from scipy.signal import butter, sosfilt

SR = 48000
OUT = Path(__file__).resolve().parent.parent / "archive" / "house-loops"
META = OUT / "loops.json"
PIANO, BRIGHT, RHODES, ORGAN, VIBES, MARIMBA, GUITAR, MUTED = 0, 1, 4, 17, 11, 12, 27, 28
BASS, STRINGS, SLOW, FLUTE = 33, 48, 49, 73

# Chords are one per bar: (bass note, voicing). Leads are four bars of (step, note, length in 16ths).
SONGS = {
    "goatty": dict(bpm=127, chords=[(45, [57, 60, 64, 67, 72]), (41, [57, 60, 64, 65, 72]), (48, [55, 60, 64, 67, 72]), (43, [55, 59, 62, 67, 71])],
        keys=PIANO, comp=[0, 3, 6, 10, 12], bass="off", lead=PIANO, double=12, hat="drive",
        melody=[[(0, 76, 3), (3, 79, 3), (6, 76, 4), (10, 74, 2), (12, 72, 4)], [(0, 72, 3), (3, 74, 3), (6, 72, 4), (10, 69, 4), (14, 72, 2)],
                [(0, 76, 3), (3, 79, 3), (6, 81, 4), (10, 79, 2), (12, 76, 4)], [(0, 74, 6), (6, 71, 4), (10, 74, 6)]]),
    "eatme": dict(bpm=122, chords=[(38, [53, 57, 60, 64]), (43, [53, 57, 59, 64]), (36, [52, 55, 59, 62]), (45, [55, 60, 64, 67])],
        keys=RHODES, comp=[0, 3, 7, 10, 14], bass="funk", lead=VIBES, double=0, hat="shuffle", extra=MUTED,
        melody=[[(0, 69, 2), (2, 72, 2), (4, 74, 2), (6, 76, 4), (10, 74, 5)], [(0, 74, 5), (6, 71, 3), (10, 74, 3), (14, 76, 2)],
                [(0, 79, 3), (3, 76, 3), (6, 74, 4), (10, 71, 5)], [(0, 72, 3), (3, 76, 3), (6, 72, 4), (10, 71, 2), (12, 69, 4)]]),
    "trackbridge": dict(bpm=120, chords=[(36, [55, 59, 62, 64]), (47, [57, 59, 62, 66]), (40, [55, 59, 62, 64]), (45, [55, 57, 60, 64])],
        keys=PIANO, comp=[2, 5, 10, 13], bass="funk", lead=STRINGS, double=12, hat="disco", extra=GUITAR,
        melody=[[(0, 79, 6), (6, 83, 4), (10, 81, 6)], [(0, 78, 6), (6, 81, 4), (10, 78, 6)],
                [(0, 76, 6), (6, 79, 4), (10, 83, 6)], [(0, 81, 9), (10, 79, 2), (12, 76, 4)]]),
    "eventrox": dict(bpm=119, chords=[(40, [55, 59, 62, 64]), (40, [55, 59, 62, 64]), (36, [55, 59, 60, 64]), (38, [54, 57, 59, 62])],
        keys=ORGAN, comp=[0, 3, 6, 11, 14], bass="off", lead=PIANO, double=12, hat="drive",
        melody=[[(0, 71, 3), (3, 74, 3), (6, 76, 4), (10, 74, 2), (12, 71, 4)], [(0, 67, 3), (3, 69, 3), (6, 71, 8)],
                [(0, 71, 3), (3, 74, 3), (6, 76, 4), (10, 79, 6)], [(0, 78, 3), (3, 76, 3), (6, 74, 4), (10, 69, 6)]]),
    "itemguessr": dict(bpm=120, chords=[(43, [54, 57, 59, 62]), (45, [52, 54, 57, 61]), (47, [57, 59, 62, 66]), (42, [52, 54, 57, 61])],
        keys=RHODES, comp=[0, 3, 8, 11], bass="deep", lead=MARIMBA, double=12, hat="shuffle",
        melody=[[(0, 74, 3), (3, 78, 3), (6, 83, 4), (10, 81, 5)], [(0, 76, 3), (3, 78, 3), (6, 81, 4), (10, 73, 5)],
                [(0, 74, 3), (3, 73, 3), (6, 71, 4), (10, 66, 5)], [(0, 69, 3), (3, 73, 3), (6, 76, 4), (10, 78, 5)]]),
    "obsidian-marker": dict(bpm=118, chords=[(43, [54, 57, 59, 62]), (45, [57, 61, 64, 69]), (42, [57, 61, 64, 66]), (47, [57, 59, 62, 66])],
        keys=PIANO, comp=[0, 3, 6, 10, 13], bass="deep", lead=RHODES, double=12, hat="shuffle",
        melody=[[(0, 71, 3), (3, 74, 3), (6, 78, 4), (10, 76, 6)], [(0, 76, 3), (3, 73, 3), (6, 69, 4), (10, 73, 6)],
                [(0, 73, 3), (3, 76, 3), (6, 78, 4), (10, 76, 6)], [(0, 74, 9), (10, 73, 2), (12, 71, 4)]]),
    "spicetify-dj-info": dict(bpm=117, chords=[(38, [54, 57, 61, 64]), (37, [52, 56, 59, 61]), (47, [54, 57, 59, 62]), (40, [54, 57, 59, 62])],
        keys=RHODES, comp=[0, 3, 7, 10, 13], bass="funk", lead=VIBES, double=0, hat="disco", extra=MUTED,
        melody=[[(0, 73, 3), (3, 76, 3), (6, 78, 4), (10, 76, 5)], [(0, 71, 3), (3, 73, 3), (6, 76, 4), (10, 73, 5)],
                [(0, 74, 3), (3, 73, 3), (6, 71, 2), (8, 69, 3), (12, 71, 4)], [(0, 71, 9), (10, 73, 2), (12, 76, 4)]]),
    "minecraft-wiki-mcp": dict(bpm=118, chords=[(42, [57, 61, 64, 68]), (47, [57, 59, 62, 66]), (38, [57, 61, 64, 66]), (37, [56, 59, 61, 64])],
        keys=PIANO, comp=[0, 3, 10, 13], bass="deep", lead=FLUTE, double=0, hat="shuffle",
        melody=[[(0, 73, 6), (6, 76, 4), (10, 78, 6)], [(0, 74, 6), (6, 71, 4), (10, 74, 6)],
                [(0, 78, 6), (6, 76, 4), (10, 73, 6)], [(0, 76, 4), (4, 73, 4), (8, 71, 4), (12, 68, 4)]]),
}
BARS = 16


# ---------------------------------------------------------------- instruments

def midi(notes, program, bpm):
    """notes: (start in beats, pitch, beats, velocity)"""
    tpq = 960
    ev = []
    for t, p, d, v in notes:
        ev += [(round(t * tpq), 1, p, v), (round((t + d) * tpq), 0, p, 0)]
    ev.sort(key=lambda e: (e[0], e[1]))
    def var(n):
        out = [n & 127]
        while n := n >> 7:
            out.insert(0, (n & 127) | 128)
        return bytes(out)
    trk = b"\x00\xff\x51\x03" + struct.pack(">I", round(6e7 / bpm))[1:] + bytes([0, 0xC0, program])
    last = 0
    for t, on, p, v in ev:
        trk += var(t - last) + bytes([0x90 if on else 0x80, p, v])
        last = t
    trk += var(tpq * 4) + b"\xff\x2f\x00"
    return b"MThd" + struct.pack(">IHHH", 6, 0, 1, tpq) + b"MTrk" + struct.pack(">I", len(trk)) + trk


def play(notes, program, bpm, font, n):
    """Plays the loop twice and keeps the second pass, with the tail of the first in it."""
    beats = BARS * 4
    twice = notes + [(t + beats, p, d, v) for t, p, d, v in notes]
    with tempfile.TemporaryDirectory() as tmp:
        m, w = Path(tmp, "a.mid"), Path(tmp, "a.wav")
        m.write_bytes(midi(twice, program, bpm))
        subprocess.run(["fluidsynth", "-ni", "-q", "-R", "0", "-C", "0", "-g", "0.5", "-r", str(SR), "-O", "s24", "-T", "wav", "-F", str(w), font, str(m)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        _, x = wavfile.read(w)
    x = x.astype(np.float64) / 2**31
    x = np.vstack([x, np.zeros((max(0, 2 * n - len(x)), 2))])[n:2 * n]
    # Match instruments by loudness, not by peak: a flute and a piano peak very differently.
    frames = np.sqrt((x[: n // 960 * 960].reshape(-1, 960, 2) ** 2).mean((1, 2)))
    return x.T * 0.2 / (np.sqrt((frames[frames > frames.max() * 0.1] ** 2).mean()) + 1e-9)


# ---------------------------------------------------------------- circular effects

def spec(x, f):
    n = x.shape[-1]
    return irfft(rfft(x) * f(rfftfreq(n, 1 / SR)), n)

def lp(x, fc, o=2): return spec(x, lambda f: 1 / np.sqrt(1 + (f / fc) ** (2 * o)))
def hp(x, fc, o=2): return spec(x, lambda f: 1 / np.sqrt(1 + (fc / np.maximum(f, 1e-3)) ** (2 * o)))
def shelf(x, fc, db): g = 10 ** (db / 20); return spec(x, lambda f: (1 + g * (f / fc) ** 2) / (1 + (f / fc) ** 2))
def bell(x, fc, db, q=1.0): return spec(x, lambda f: 10 ** ((db / 20) * np.exp(-0.5 * (np.log2(np.maximum(f, 1) / fc) * 2 * q) ** 2)))

def reverb(x, secs, rng, pre=0.018, tone=5200):
    n = x.shape[-1]
    L = min(n, int(secs * SR * 1.3))
    ir = rng.standard_normal((2, L)) * np.exp(-6.9 * np.arange(L) / (secs * SR))
    ir[:, : int(0.004 * SR)] *= np.linspace(0, 1, int(0.004 * SR))
    full = np.zeros((2, n)); full[:, :L] = ir / np.sqrt((ir**2).sum(1, keepdims=True))
    wet = irfft(rfft(np.roll(x, int(pre * SR), 1)) * rfft(full), n)
    return lp(hp(wet, 280), tone)

def echo(x, d, fb, reps=5):
    y = np.zeros_like(x)
    for i in range(1, reps + 1):
        t = np.roll(x, i * d, 1) * fb**i
        y += t if i % 2 else t[::-1]
    return lp(hp(y, 350), 3800)

def widen(x, ms=11, amt=0.45):
    m, side = x.mean(0), (x[0] - x[1]) / 2
    side = side + amt * (np.roll(m, int(ms * SR / 1000)) - np.roll(m, int(ms * 1.7 * SR / 1000))) * 0.5
    return np.stack([m + side, m - side])

def compress(x, thr, ratio, att, rel):
    lvl = np.abs(x).max(0)
    hop = 48
    env = lvl[: len(lvl) // hop * hop].reshape(-1, hop).max(1)
    a, r = np.exp(-hop / SR / att), np.exp(-hop / SR / rel)
    g, s = np.zeros(len(env)), 0.0
    for lap in range(2):  # second lap starts from where the loop ends
        for i, e in enumerate(env):
            s = e + (s - e) * (a if e > s else r)
            g[i] = s
    db = 20 * np.log10(g + 1e-9)
    gain = 10 ** (-np.maximum(0, db - thr) * (1 - 1 / ratio) / 20)
    return x * np.interp(np.arange(x.shape[1]), (np.arange(len(gain)) + 0.5) * hop, gain, period=x.shape[1])


# ---------------------------------------------------------------- drums

def band(x, lo, hi): return sosfilt(butter(2, [lo, hi], "band", fs=SR, output="sos"), x)

def drum_kit(rng):
    t = lambda s: np.arange(int(s * SR)) / SR
    k = t(0.42)
    f = 47 + 175 * np.exp(-k * 48) + 55 * np.exp(-k * 11)
    kick = np.tanh(1.9 * np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-k * 7.2)) * np.minimum(1, (0.42 - k) * 30)
    kick[:220] += rng.standard_normal(220) * np.linspace(0.32, 0, 220)
    c = t(0.32)
    body = np.exp(-c * 20) * 0.75
    for d in (0, 0.0095, 0.0205):
        i = int(d * SR); body[i:] += np.exp(-c[: len(c) - i] * 230)
    clap = band(rng.standard_normal(len(c)), 850, 5200) * body
    metal = lambda s: sum(np.sign(np.sin(2 * np.pi * q * t(s) + i)) for i, q in enumerate((3217, 4159, 5389, 6673, 7417, 8923)))
    def hat(s, dec):
        n = len(t(s)); x = 0.6 * rng.standard_normal(n) + 0.16 * metal(s)
        return sosfilt(butter(4, 7200, "high", fs=SR, output="sos"), x) * np.exp(-t(s) * dec) * np.minimum(1, (s - t(s)) * 200)
    s = t(0.09)
    shaker = band(rng.standard_normal(len(s)), 5200, 11000) * np.sin(np.pi * np.minimum(1, s / 0.09)) ** 1.6
    r = t(0.07)
    rim = (np.sin(2 * np.pi * 1720 * r) + 0.6 * np.sin(2 * np.pi * 640 * r)) * np.exp(-r * 85)
    kit = dict(kick=kick, clap=clap, closed=hat(0.09, 58), open=hat(0.26, 13), shaker=shaker, rim=rim)
    return {n: x / np.abs(x).max() for n, x in kit.items()}

def swing(step): return step / 4 + (0.034 if step % 2 else 0)

def drums(style, beat, n, rng):
    kit = drum_kit(rng)
    bus = {k: np.zeros((2, n)) for k in kit}
    def put(name, beats, gain, pan=0.0):
        x = kit[name] * gain
        i = (int(beats * beat * SR) + np.arange(len(x))) % n
        bus[name][0, i] += x * np.cos((pan + 1) * np.pi / 4) * 1.414
        bus[name][1, i] += x * np.sin((pan + 1) * np.pi / 4) * 1.414
    for bar in range(BARS):
        b0, calm, last = bar * 4, 8 <= bar < 10, bar % 8 == 7
        for q in range(4):
            if not (last and q == 3): put("kick", b0 + q, 1)
            if q % 2: put("rim" if calm else "clap", b0 + q, 0.5 if calm else 0.62)
            put("open", b0 + q + 0.5, 0.3 if style != "shuffle" else 0.2, 0.12)
        for s in range(16):
            v = rng.uniform(0.85, 1.1)
            if style == "shuffle": put("shaker", b0 + swing(s), v * (0.17 if s % 4 == 2 else 0.1 if s % 2 else 0.07), -0.35)
            if style == "drive" and s % 4 != 2: put("closed", b0 + swing(s), v * (0.13 if s % 2 else 0.09), -0.2)
            if style == "disco" and s % 4 in (0, 3): put("closed", b0 + swing(s), v * 0.13, -0.2)
            if style != "drive" and s in (3, 11): put("closed", b0 + swing(s), v * 0.09, 0.4)
        if bar % 2: put("rim", b0 + swing(7), 0.16, 0.45); put("rim", b0 + swing(10), 0.12, 0.45)
        if last:
            for s, g in ((12, 0.3), (14, 0.42), (15, 0.5)): put("clap", b0 + swing(s), g)
    return bus


# ---------------------------------------------------------------- arrangement

BASSLINES = {  # (step, semitones above the root, length)
    "off": [(2, 0, 1.7), (6, 0, 1.7), (10, 0, 1.7), (13, 12, 1), (14, 0, 1.7)],
    "funk": [(0, 0, 2.4), (3, 0, 1), (6, 12, 1.2), (7, 0, 1.4), (10, 0, 2), (13, 7, 1), (14, 12, 1.4)],
    "deep": [(0, 0, 3), (3, 0, 2), (7, 0, 1.5), (10, 0, 3), (14, 7, 1.5)],
}

def press(name, font):
    s = SONGS[name]
    rng = np.random.default_rng(sum(map(ord, name)))
    # Nudge the tempo by a hair so the loop length is quick to transform.
    n = next_fast_len(round(BARS * 4 * 60 / s["bpm"] * SR), real=False)
    beat = n / SR / (BARS * 4)
    tempo = 60 / beat
    hum = lambda v, w=6: int(np.clip(v + rng.integers(-w, w + 1), 1, 127))
    late = lambda: rng.uniform(0, 0.012)
    chords, bass, lead, pad, extra = [], [], [], [], []
    for bar in range(BARS):
        root, v = s["chords"][bar % 4]
        t0 = bar * 4
        calm = 8 <= bar < 12
        hits = s["comp"] if bar % 4 != 3 else s["comp"][:-1] + [s["comp"][-1] + 1]
        for i, st in enumerate(hits):
            gap = (hits + [16])[i + 1] - st
            for p in v: chords.append((t0 + swing(st) + late(), p, min(gap, 4 if calm else 2.6) / 4 * 0.92, hum(92 if st in (0, 10) else 80)))
        for st, iv, ln in BASSLINES[s["bass"]]:
            bass.append((t0 + swing(st), root - 12 + iv if root >= 40 else root + iv, ln / 4 * 0.95, hum(104 if iv == 0 else 90, 4)))
        for p in v[:4]: pad.append((t0, p + (12 if bar >= 8 else 0), 3.98, 74))
        if s.get("extra"):
            for st in (2, 5, 7, 10, 13, 15):
                for p in v[-2:]: extra.append((t0 + swing(st) + late(), p + 12, 0.16, hum(74 if st % 4 == 2 else 58)))
        if not calm:
            for st, p, ln in s["melody"][bar % 4]:
                vel = 96 if st in (0, 6) else 86
                lead.append((t0 + swing(st) + late(), p, ln / 4 * 0.96, hum(vel)))
                if bar >= 12 and s["double"]: lead.append((t0 + swing(st) + late(), p + (12 if p < 84 else -12), ln / 4 * 0.9, hum(vel - 22)))
    r = lambda notes, prog: play(notes, prog, tempo, font, n)

    d = drums(s["hat"], beat, n, rng)
    t = (np.arange(n) / SR) % beat / beat  # one ramp per beat
    duck = lambda depth: 1 - depth * np.clip(1 - t / 0.62, 0, 1) ** 1.4

    keys = widen(hp(r(chords, s["keys"]), 170))
    if s["keys"] in (PIANO, BRIGHT): keys = shelf(bell(keys, 320, -3), 2400, 6)
    if s["keys"] == ORGAN: keys = lp(keys, 5200) * 0.8
    if s["keys"] == RHODES: keys = shelf(bell(np.tanh(keys * 1.6) / 1.6, 260, -2), 2600, 3)
    ld = hp(r(lead, s["lead"]), 260)
    if s["lead"] in (PIANO, MARIMBA, VIBES): ld = shelf(ld, 2400, 5)
    st = widen(hp(r(pad, SLOW), 330), 17, 0.7)
    low = r(bass, BASS).mean(0)
    sub = np.zeros(n)
    for b, p, ln, _ in bass:
        L = int((ln * beat + 0.03) * SR); x = np.arange(L) / SR
        f = 440 * 2 ** ((p - 69) / 12)
        env = np.minimum(1, x / 0.006) * np.minimum(1, (L / SR - x) / 0.03)
        i = (int(b * beat * SR) + np.arange(L)) % n
        sub[i] += np.sin(2 * np.pi * f * x) * env
    low = np.tanh(1.5 * (0.62 * lp(hp(low, 60), 1900) + 0.5 * sub)) * 0.72
    low = np.stack([low, low])

    lift = np.ones(n) * 0.55
    a, b = n // 2, n * 3 // 4
    lift[a:b] = 1.15  # strings carry the middle eight
    lift = lp(lift, 1.2, 1)

    send = keys * 0.42 + ld * 0.6 + st * 0.3 + d["clap"] * 0.28 + d["rim"] * 0.3
    music = keys * 0.42 * duck(0.42) + ld * 0.46 * duck(0.2) + st * 0.17 * lift * duck(0.55)
    if s.get("extra"): music = music + np.roll(widen(hp(r(extra, s["extra"]), 420)), 90, 1) * 0.14 * duck(0.3)
    music = music + reverb(send, 1.7, rng) * 0.26 * duck(0.45) + echo(ld, int(beat * 0.75 * SR), 0.36) * 0.2 * duck(0.3)
    perc = d["clap"] * 0.42 + d["open"] * 0.5 + d["closed"] * 0.55 + d["shaker"] * 0.6 + d["rim"] * 0.3
    mix = music + low * 0.4 * duck(0.62) + d["kick"] * 0.6 + perc
    mix = compress(hp(mix, 28), -13, 2.2, 0.012, 0.14)
    mix = np.tanh(mix / np.percentile(np.abs(mix), 99.7) * 0.72)
    mix *= 0.78 / np.abs(mix).max()

    # A little extra on both sides keeps the encoder's padding out of the loop.
    ext = int(0.25 * SR)
    padded = np.concatenate([mix[:, -ext:], mix, mix[:, :ext]], 1)
    with tempfile.TemporaryDirectory() as tmp:
        w = Path(tmp, "a.wav")
        wavfile.write(w, SR, (padded.T * 32767).astype(np.int16))
        OUT.mkdir(parents=True, exist_ok=True)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(w), "-c:a", "libmp3lame", "-b:a", "144k", str(OUT / f"{name}.mp3")], check=True)
    return name, n / SR


if __name__ == "__main__":
    font, names = sys.argv[1], sys.argv[2:] or list(SONGS)
    meta = json.loads(META.read_text()) if META.exists() else {}
    with ProcessPoolExecutor(4) as pool:
        for name, secs in pool.map(press, names, [font] * len(names)):
            print(f"{name:22} {SONGS[name]['bpm']} BPM  {secs:.2f} s")
            meta[name] = {"bpm": SONGS[name]["bpm"], "seconds": secs, "lead": 0.25}
    META.write_text(json.dumps(meta, indent=2) + "\n")
