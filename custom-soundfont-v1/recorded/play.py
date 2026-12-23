"""Render notes through the app's own synth (FluidSynth WASM) from Python.

    from recorded.play import render, notes
    x = render('packs/000-032.sf3', '0:32', notes([(36, 0, .8, 90), (43, 1, .8, 90)]))      # (n, 2) float64 @ 44100

Many jobs at once are much faster than one by one: render_many([(sf3, preset, job), ...]).
CSF_REPO_ROOT must point at an up-to-date checkout with node_modules when this folder's repo is behind.
"""
import json, subprocess, tempfile
from pathlib import Path
import soundfile as sf

ROOT = Path(__file__).resolve().parent.parent


def notes(seq, **job):
    """[(key, on, dur, vel)] -> job. dur None = no note-off (drums)."""
    return {'events': [{'pitch': int(k), 'on': float(t), 'off': None if d is None else float(t + d), 'vel': int(v)}
                       for k, t, d, v in seq], **job}


def render_many(jobs, tmp=None):
    d = Path(tempfile.mkdtemp(prefix='play-', dir=ROOT / '.work'))
    try:
        batch = []
        for i, (sf3, preset, job) in enumerate(jobs):
            batch.append({'sf3': str(Path(sf3).resolve()), 'preset': preset, 'job': job, 'out': str(d / f'{i}.wav'), 'raw': True})
        (d / 'jobs.json').write_text(json.dumps(batch))
        r = subprocess.run(['node', 'tools/render.mjs', '--batch', str(d / 'jobs.json'), '--raw'], cwd=ROOT, capture_output=True, text=True)
        if r.returncode:
            raise RuntimeError(r.stderr[-800:] or r.stdout[-800:])
        return [sf.read(d / f'{i}.wav', always_2d=True)[0] for i in range(len(jobs))]
    finally:
        for f in d.iterdir():
            f.unlink()
        d.rmdir()


def render(sf3, preset, job):
    return render_many([(sf3, preset, job)])[0]
