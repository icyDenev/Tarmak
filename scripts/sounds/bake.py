"""Turns the recordings in sound-sources/ into the short clips and seamless loops in src/audio/sounds/.

Needs ffmpeg, numpy and scipy. Run from the repository root, after `node scripts/sounds/fetch.mjs`:
    python3 scripts/sounds/bake.py
"""
import html, json, os, subprocess
import numpy as np
from scipy.signal import butter, sosfiltfilt, stft, istft
from scipy.ndimage import gaussian_filter1d

SR = 44100
SRC, OUT = 'sound-sources', 'src/audio/sounds'
rng = np.random.default_rng(7)

# Engine loops: recording, time window, frequency range of the loudest exhaust line, and which multiple of
# crankshaft speed that line is. A pair in place of a frequency is its value at the start and the end. The line is followed so that the loop has a constant, known rpm.
ENGINES = {
    'i4-1': (669618, 0.2, 2.5, 28, 32, 2), 'i4-2': (669618, 10.2, 12.4, 90, 105, 2), 'i4-3': (669618, 54, 60, 118, 130, 2),
    'i4-4': (669618, 41.5, 45, 165, 200, 2),
    'v6-1': (755999, 2.85, 3.45, (108, 75), (132, 108), 3), 'v6-2': (755999, 1.95, 2.75, 135, 215, 3), 'v6-3': (755999, 1.4, 1.9, 205, 235, 3),
    'v8-1': (205510, 8.0, 9.0, 60, 72, 4), 'v8-2': (205715, 5.0, 6.2, 105, 122, 4), 'v8-3': (205715, 14.2, 15.35, 180, 206, 4),
    'v8-4': (205510, 4.9, 5.65, (308, 218), (338, 246), 4),
    'v10-1': (457733, 9.5, 12.5, 30, 45, 2.5), 'v10-2': (457733, 20, 26, 74, 86, 2.5), 'v10-3': (457733, 33.5, 38, 104, 124, 2.5),
    'v10-4': (457733, 49.5, 54, 160, 182, 2.5), 'v10-5': (429099, 28.0, 29.6, 205, 262, 2.5),
}
# A drone in the recording that does not follow the engine, to be filtered out.
HUM = {'v8-4': (322, 385)}
# Loops whose recording is mostly roar: which loop lends them its tone, and how much of it.
ROAR = {'v8-4': ('v8-3', .55)}
TILT = -4.5
# Steady noise loops: recording, start, end, length of the loop, high-pass, low-pass.
TEXTURES = {
    'skid': (454687, 11.15, 12.3, 2.6, 300, 12000), 'road': (582529, 8, 24, 5, 50, 9000), 'rain': (614174, 20, 60, 5, 500, 14000),
    'rotor': (721300, 46.5, 53, 5, 40, 5000),
}
# Loops cut at exact repeats of the sound itself: recording, start, end, low-pass.
CYCLES = {'wail': (58014, 8.06, 16.12, 6000), 'yelp': (58015, 1.0, 3.0, 6000)}
# One-shots: recording, start, end, peak level in dB, fade-out.
CLIPS = {
    'hit-1': (587443, 4.6, 5.9, -4, .3), 'hit-2': (587443, 8.25, 9.8, -4, .3), 'hit-3': (587443, 14.6, 16.0, -4, .3),
    'crash-1': (592388, 0, 2.2, -2, .4), 'crash-2': (587443, 0, 1.45, -2, .3), 'crash-3': (237375, .38, 2.4, -2, .5),
    'smash-1': (270298, 12.45, 16.2, 0, .8), 'smash-2': (270297, 12.3, 16.0, 0, .8),
    'glass': (806423, 0, 1.6, -5, .5),
    'horn-1': (349922, 0, .42, -4, .1), 'horn-2': (435497, 0, .72, -4, .15), 'horn-3': (182474, 1.25, 1.62, -4, .1),
}
# Long honks: a short honk's steady part, held. Recording, start, steady part, end, seconds to hold.
HONKS = {
    'horn-1-long': (349922, 2.5, 2.62, 2.88, 3.2, 1.7), 'horn-2-long': (435497, 0, .12, .5, .8, 2.0), 'horn-3-long': (182474, 1.65, 1.8, 2.45, 2.75, 1.5),
}

def load(i):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', f'{SRC}/{i}.ogg', '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)

cache = {}
def cut(i, a, b):
    if i not in cache: cache[i] = load(i)
    return cache[i][int(a * SR):int(b * SR)].copy()

def band(x, lo, hi):
    if lo: x = sosfiltfilt(butter(2, lo, 'high', fs=SR, output='sos'), x)
    return sosfiltfilt(butter(3, hi, 'low', fs=SR, output='sos'), x)

def ridge(x, lo, hi):
    """Frequency of the loudest line between lo and hi, as a smooth function of time."""
    lo, hi = np.broadcast_to(lo, 2), np.broadcast_to(hi, 2)
    n = int(max(.12, 7 / lo.min()) * SR); w = np.hanning(n); size = 2 ** 17
    f = np.fft.rfftfreq(size, 1 / SR)
    t, v, a = [], [], []
    for i in range(0, len(x) - n, int(.02 * SR)):
        at = (i + n / 2) / len(x); k = np.where((f >= lo[0] + (lo[1] - lo[0]) * at) & (f <= hi[0] + (hi[1] - hi[0]) * at))[0]
        m = np.abs(np.fft.rfft(x[i:i + n] * w, size))[k]
        t.append((i + n / 2) / SR); v.append(f[k[m.argmax()]]); a.append(m.max())
    t, v, a = map(np.array, (t, v, a))
    keep = np.ones(len(t), bool)
    for _ in range(4):
        p = np.polyfit(t[keep], v[keep], min(4, 1 + len(t) // 12), w=np.sqrt(a[keep]))
        err = np.abs(np.polyval(p, t) - v); keep = err < max(1.0, 2.5 * np.median(err))
    s = np.arange(len(x)) / SR
    return np.interp(s, t, np.polyval(p, t)), np.median(err)

BANDS = np.geomspace(40, 14000, 26)

def flatten(x, tilt=None):
    """Hold every part of the spectrum at a steady level, so that a loop does not throb. With `tilt`, also
    lean the spectrum most of the way towards one that falls by that many dB per octave, so that loops from
    different microphones match and the engine carries on a phone speaker, which plays little below 300 Hz."""
    f, _, S = stft(x, SR, nperseg=2048, noverlap=1536)
    P = np.abs(S) ** 2; L = []
    for lo, hi in zip(BANDS[:-1], BANDS[1:]):
        k = (f >= lo) & (f < hi)
        if not k.any(): k[np.abs(f - (lo * hi) ** .5).argmin()] = True
        L.append(10 * np.log10(P[k].mean(0) + 1e-12))
    L = np.array(L); mid = np.sqrt(BANDS[:-1] * BANDS[1:])
    G = np.clip(np.median(L, 1, keepdims=True) - gaussian_filter1d(L, 8, axis=1), -14, 14)
    if tilt is not None:
        have = gaussian_filter1d(np.median(L, 1), 1.5); want = tilt * np.log2(np.maximum(mid, 120) / 120)
        ref = (mid > 100) & (mid < 1500); want += (have - want)[ref].mean()
        G += (np.clip(want - have, -12, 16) * .7 * (mid < 7000))[:, None]
    gain = np.array([np.interp(np.log(np.maximum(f, 1)), np.log(mid), g) for g in G.T]).T
    y = istft(S * 10 ** (gain / 20), SR, nperseg=2048, noverlap=1536)[1]
    return y[:len(x)]

def grains(x, period, cycles, seconds, fade):
    """A seamless loop of a whole number of cycles, joined from short pieces of x at matching points of the cycle."""
    f = int(fade * SR); longest = len(x) - 2 * f - int(2 * period) - 2
    each = max(1, int(min(longest * .5, seconds * SR) / period)); n = max(2, round(cycles / each))
    edge = np.round(np.linspace(0, cycles, n + 1).round() * period).astype(int); total = edge[-1]
    out = np.zeros(total); up = np.sin(np.linspace(0, np.pi / 2, f)) ** 2; first = prev = None
    for j in range(n):
        size = edge[j + 1] - edge[j]; hi = len(x) - size - f
        def join(end, b): # how well the piece starting at b carries on from the sample `end`
            u, v = x[end:end + f], x[b:b + f]; return (u * v).sum() / np.sqrt((u ** 2).sum() * (v ** 2).sum() + 1e-12)
        if prev is None: at = int(rng.integers(0, hi)); first = at
        else:
            if period > 1:
                c = [prev + int(round(q * period)) + d for q in range(-int(len(x) / period), int(len(x) / period) + 1) for d in range(-6, 7, 2)]
                c = [v for v in c if 0 <= v < hi and abs(v - prev) > f]
            else: c = rng.integers(0, hi, 60).tolist()
            score = np.array([join(prev, v) + (join(v + size, first) if j == n - 1 else 0) for v in c])
            at = c[int(rng.choice(np.argsort(-score)[:max(1, len(c) // (4 if j < n - 1 else 40))]))]
        g = x[at:at + size + f].copy(); g[:f] *= up; g[size:] *= up[::-1]
        np.add.at(out, (np.arange(size + f) + edge[j]) % total, g); prev = at + size
    return out

os.makedirs(OUT, exist_ok=True)
for f in os.listdir(OUT): os.remove(f'{OUT}/{f}')
index = {}
PAD = int(.1 * SR)

def write(name, x, kbps, **info):
    raw = x.astype(np.float32).tobytes()
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', f'{kbps}k', '-map_metadata', '-1', f'{OUT}/{name}.mp3'], input=raw, check=True)
    index[name] = info

def write_loop(name, x, rms, kbps, **info):
    x = x * 10 ** (rms / 20) / np.sqrt((x ** 2).mean())
    peak = np.abs(x).max()
    if peak > .95: x = np.tanh(x * 1.0) if peak < 2 else x * .95 / peak
    # MP3 adds silence at both ends, so the file runs past the loop and the player loops inside it.
    y = np.concatenate([x[-PAD:], x, x[:PAD]])
    write(name, y, kbps, loop=round(len(x) / SR, 6), **info)

loops = {}
for name, (i, a, b, lo, hi, order) in ENGINES.items():
    x = band(cut(i, a, b), 25, 15000)
    if name in HUM: x = sosfiltfilt(butter(2, HUM[name], 'bandstop', fs=SR, output='sos'), x)
    f, err = ridge(x, lo, hi)
    target = f.mean(); phase = np.concatenate([[0], np.cumsum(f)[:-1]]) / SR
    x = np.interp(np.arange(0, phase[-1], target / SR), phase, x)
    rpm = target / order * 60; period = SR * 120 / rpm # one engine cycle is two turns of the crankshaft
    y = grains(flatten(x, TILT), period, round(2.6 * rpm / 120), .5, .05)
    if name in ROAR:
        # A clean tone from the loop below, sped up to this rpm, under the roar of the real thing.
        below, was, share = loops[ROAR[name][0]], loops[ROAR[name][0] + '/rpm'], ROAR[name][1]
        whole = round(len(below) / (SR * 120 / was)); tone = np.interp(np.arange(round(whole * period)) * len(below) / round(whole * period), np.arange(len(below) + 1), np.append(below, below[0]))
        roar = grains(flatten(x, TILT), period, whole, .5, .05)
        y = tone / tone.std() * share + roar / roar.std() * (1 - share)
    loops[name], loops[name + '/rpm'] = y, rpm
    write_loop(name, y, -17, 64, rpm=round(rpm))
    print(f'{name:6} {rpm:5.0f} rpm  source {len(x) / SR:.2f}s  line error {err:.2f} Hz')
for name, (i, a, b, seconds, lo, hi) in TEXTURES.items():
    write_loop(name, grains(flatten(band(cut(i, a, b), lo, hi)), 1, int(seconds * SR), .8, .12), -18, 64)
for name, (i, a, b, hi) in CYCLES.items():
    x = band(cut(i, 0, 16.1 if i == 58014 else 5.2), 200, hi)
    n = int((b - a) * SR); best = None
    # The repeat that matches itself best, near the wanted length.
    s = int(a * SR) if i != 58014 else 200; w = 4000
    lags = np.arange(int(n * .97), min(int(n * 1.03), len(x) - s - w - 1))
    c = [np.dot(x[s:s + w], x[s + l:s + l + w]) for l in lags]; n = int(lags[int(np.argmax(c))])
    y = x[s:s + n].copy(); k = 1500; r = np.linspace(0, 1, k); y[:k] = y[:k] * r + x[s + n:s + n + k] * (1 - r)
    write_loop(name, y, -18, 48)
def shot(x, level, fade):
    n = int(fade * SR); x[-n:] *= np.cos(np.linspace(0, np.pi / 2, n)); x[:60] *= np.linspace(0, 1, 60)
    return x * 10 ** (level / 20) / np.abs(x).max()
for name, (i, a, b, level, fade) in CLIPS.items():
    write(name, shot(band(cut(i, a, b), 30, 16000), level, fade), 64)
for name, (i, a, s0, s1, b, hold) in HONKS.items():
    head, mid, tail = cut(i, a, s0), cut(i, s0, s1), cut(i, s1, b)
    # Hold the note by repeating the steady part at the lag where it matches itself best.
    w = int(.04 * SR); lags = np.arange(int(len(mid) * .5), len(mid) - w)
    n = lags[int(np.argmax([np.dot(mid[:w], mid[l:l + w]) / np.linalg.norm(mid[l:l + w]) for l in lags]))]
    r = np.sin(np.linspace(0, np.pi / 2, w)) ** 2; ring = mid[:n].copy(); ring[:w] = mid[:w] * r + mid[n:n + w] * (1 - r)
    k = max(1, round(hold * SR / n)); x = np.concatenate([head, mid[:n], np.tile(ring, k), ring[:0], mid[n:n + w] * (1 - r) + mid[:w] * r, mid[w:], tail])
    write(name, shot(band(x, 100, 15000), -4, .15), 64)
json.dump(index, open(f'{OUT}/index.json', 'w'), indent=1)
used = {v[0] for table in (ENGINES, TEXTURES, CYCLES, CLIPS, HONKS) for v in table.values()}
credits = [{'title': html.unescape(s['title']).removesuffix(f" by {s['author']}"), 'author': s['author'], 'url': s['url'], 'licence': s['licences'][0].replace('http:', 'https:')}
           for s in json.load(open(f'{SRC}/sources.json')) if s['id'] in used]
json.dump(credits, open(f'{OUT}/credits.json', 'w'), indent=1, ensure_ascii=False)
print(sum(os.path.getsize(f'{OUT}/{f}') for f in os.listdir(OUT)) // 1024, 'KB in', len(index), 'sounds')
