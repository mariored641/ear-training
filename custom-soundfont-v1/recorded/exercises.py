"""The piano, guitar, bass and drums of the ear-training exercises, played from our own packs into small mp3 files.

    python recorded/exercises.py            # -> <app>/public/audio/own-v1/{piano,guitar,bass,drums}/*.mp3 and index.json

Until 2026-12-24 the exercises loaded these sounds from other people's demo sites (Salamander piano: credit required; FluidR3
and MusyngKite: licence terms; drums: no licence at all). Same rule as for the backing tracks: 100 % ours, served by the app.
Levels follow the old files, so no volume in the exercises has to change; unlike them, every note is equally loud.
A changed sound needs a new folder name (own-v2): browsers keep these files for a year.
"""
import json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from scipy import signal  # noqa: E402
from recorded.lib import R, db, hz, lin, loud, mono  # noqa: E402
from recorded.play import notes, render_many  # noqa: E402
OUT = Path(os.environ.get('CSF_REPO_ROOT', ROOT.parent)) / 'public/audio/own-v1'
ROOM = [.5, .35, 1, .3]                       # the app's own room
NAMES = 'C Cs D Ds E F Fs G Gs A As B'.split()
name = lambda k: f'{NAMES[k % 12]}{k // 12 - 1}'

# instrument: pack, keys, velocity, seconds, fade, loudness (first .4 s), channels, kbit/s
TONAL = {
    'piano': ('000-000', range(36, 92, 4), 82, 4.2, 1.2, -23.0, 2, 80),
    'guitar': ('000-024', (40, 45, 50, 53, 55, 58, 60, 62, 64, 67, 71, 75, 79), 88, 3.2, .9, -28.5, 1, 56),
    'bass': ('000-033', range(33, 61, 3), 92, 2.2, .6, -24.2, 1, 56),
}
# drum machine lane: key in the studio kit, velocity, seconds, loudness of the hit (first .1 s)
DRUMS = {
    'kick': (36, 112, .6, -15.8), 'snare': (38, 108, .55, -17.9), 'hat': (42, 100, .22, -24.3), 'openHat': (46, 100, 1.1, -22.5), 'ride': (51, 96, 1.8, -24.0),
    'rim': (37, 108, .3, -20.5), 'tom': (48, 108, .9, -18.5), 'floorTom': (43, 108, 1.1, -18.0), 'clap': (39, 108, .45, -20.0), 'shaker': (82, 100, .2, -25.0),
    'cowbell': (56, 100, .4, -22.5), 'clave': (75, 100, .3, -21.5),
}


def centre_low(x, k, below=520):
    """Two microphones on a piano hear the low strings in opposite phase on some notes, and a phone adds both sides up: E2 came
    out 6 dB softer than its neighbours. Below 520 Hz, take one microphone, the one that hears the fundamental better."""
    X = np.abs(np.fft.rfft(x[:R] * np.hanning(len(x[:R]))[:, None], axis=0)) ** 2
    f = np.fft.rfftfreq(len(x[:R]), 1 / R)
    m = (f > .9 * hz(k)) & (f < 1.1 * hz(k))
    side = int(np.argmax(X[m].sum(0)))
    n = 1023
    lp = signal.firwin(n, below, fs=R)
    low = np.stack([signal.fftconvolve(x[:, c], lp, 'full')[n // 2:n // 2 + len(x)] for c in (0, 1)], 1)
    return x - low + low[:, [side]]


def finish(x, secs, fade, level, win):
    """Cut at the very start of the sound, fade the end, set the loudness; never over -1 dBFS."""
    m = np.abs(x).max(1)
    x = x[max(0, int(np.argmax(m > .015 * m.max())) - 24):][:int(secs * R)].copy()
    n = int(fade * R)
    x[-n:] *= np.cos(np.linspace(0, np.pi / 2, n))[:, None] ** 2
    g = level - loud(mono(x)[:int(1.5 * win * R)] if win < .4 else mono(x), win)
    return x * lin(min(g, -1 - db(np.abs(x).max())))


def write(x, path, kbit):
    path.parent.mkdir(parents=True, exist_ok=True)
    ch = x.shape[1]
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'f32le', '-ar', str(R), '-ac', str(ch), '-i', '-', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', f'{kbit}k', str(path)],
                   input=x.astype('<f4').tobytes(), check=True)


def main():
    jobs, todo = [], []
    for inst, (pack, keys, vel, secs, fade, level, ch, kbit) in TONAL.items():
        for k in keys:
            jobs.append((ROOT / f'packs/{pack}.sf3', f'0:{int(pack[4:])}', notes([(k, 0, secs + .3, vel)], reverb=ROOM if ch == 2 else [0, 0, 0, 0])))
            todo.append((f'{inst}/{name(k)}', secs, fade, level, .4, ch, kbit, k))
    for lane, (k, vel, secs, level) in DRUMS.items():
        jobs.append((ROOT / 'packs/128-000.sf3', '128:0', notes([(k, 0, None, vel)], reverb=[0, 0, 0, 0])))
        todo.append((f'drums/{lane}', secs, min(.25, secs * .5), level, .1, 1, 96, k))
    out = {}

    def one(a):
        x, (path, secs, fade, level, win, ch, kbit, k) = a
        y = finish(centre_low(x, k) if ch == 2 else mono(x)[:, None], secs, fade, level, win)
        write(y, OUT / f'{path}.mp3', kbit)
        return path, dict(seconds=round(len(y) / R, 2), bytes=(OUT / f'{path}.mp3').stat().st_size, loud=round(loud(mono(y)[:int(1.5 * win * R)] if win < .4 else mono(y), win), 1), peak=round(db(np.abs(y).max()), 1))

    with ThreadPoolExecutor(8) as ex:
        out = dict(ex.map(one, zip(render_many(jobs), todo)))
    index = {}
    for p in out:
        a, b = p.split('/')
        index.setdefault(a, []).append(b)
    (OUT / 'index.json').write_text(json.dumps(dict(source='custom-soundfont-v1/recorded/exercises.py', licence='our own sounds, from CC0 recordings', files=index), indent=1) + '\n', encoding='utf8', newline='\n')
    for a in index:
        v = [out[f'{a}/{b}'] for b in index[a]]
        print(f"{a:7} {len(v):3d} files {sum(x['bytes'] for x in v) / 1024:5.0f} KB   loudness {min(x['loud'] for x in v)} to {max(x['loud'] for x in v)}   highest peak {max(x['peak'] for x in v)} dB")


if __name__ == '__main__':
    main()
