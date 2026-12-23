"""A listening page for the owner: whole bands and single instruments, before and after, same moment, same loudness.

    python tools/before_after.py            -> listening/before-after.html (one file, plays anywhere, also on a phone)

"Before" for the bands is the live app: its packs (.work/prod/packs) and its own arrangements (.work/live, made by running
tools/stems.mjs there with CSF_REPO_ROOT at a checkout of main). "Before" for single instruments is the version the owner
rated on 22.12.2026. Ratings stay in the browser; a button copies them as text.
"""
import base64, json, subprocess, sys
from pathlib import Path
import numpy as np
import soundfile as sf
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT)); sys.path.insert(0, str(ROOT / 'tools'))
from recorded.build import KIT_OF
from recorded.calibrate import integrated
from loudness import REVERB, render, warmth
OUT, TMP = ROOT / 'listening/before-after.html', ROOT / '.work/ba'

BANDS = [('jazz_swing', "סווינג ג'אז", 4), ('jazz_bebop', 'ביבופ', 4), ('latin_bossa', 'בוסה נובה', 4), ('latin_salsa', 'סלסה', 4), ('latin_mambo', 'ממבו', 4),
         ('reggae', 'רגאיי', 4), ('blues_chicago', 'שאפל שיקגו', 4), ('blues_twelve', 'בלוז איטי 12/8', 4), ('rock_classic', 'רוק קלאסי', 4), ('rock_power_ballad', 'פאוור בלאד', 12),
         ('rock_gallop', 'רוק כבד', 4), ('country_highway', "קאנטרי רוק", 4), ('country_bluegrass', 'בלוגראס', 4), ('gen_pop_ballad', 'בלדת פופ', 4)]
# (program, name, score on 22.12, style, channel, start)
SINGLE = [(24, 'גיטרה קלאסית', 9, 'latin_bossa', None), (25, 'אקוסטית', 10, 'country_highway', None), (26, "גיטרת ג'אז", 7, 'jazz_swing', None), (27, 'קלין', 8, 'country_highway', None),
          (28, 'מיוט', 9, 'reggae', None), (29, 'אוברדרייב', 8, 'rock_southern', None), (30, 'דיסטורשן', 7, 'rock_strip', None), (105, "בנג'ו", 10, 'country_bluegrass', None)]
SECS = 17
LIVE = '../live/.work/stems/'                  # as seen from .work/stems, where play-stems.mjs looks


def mp3(path, t0, secs, level=-16.0):
    x, sr = sf.read(path, always_2d=True)
    x = np.clip(x, -1, 1)[int(t0 * sr):int((t0 + secs) * sr)]          # the live app clipped at full scale: keep that
    k = int(.02 * sr); x[:k] *= np.linspace(0, 1, k)[:, None]; x[-20 * k:] *= np.linspace(1, 0, 20 * k)[:, None] ** 1.5
    x = x * 10 ** ((level - integrated(x)) / 20)
    p = np.abs(x).max()
    if p > .98:
        x *= .98 / p
    r = subprocess.run(['ffmpeg', '-loglevel', 'error', '-f', 'f32le', '-ar', str(sr), '-ac', '2', '-i', '-', '-b:a', '144k', '-f', 'mp3', '-'], input=x.astype('<f4').tobytes(), capture_output=True, check=True)
    return p, base64.b64encode(r.stdout).decode()


def pair(a, b, t0, secs):
    """Both at the same loudness, and both turned down together if one of them would pass full scale."""
    pa, _ = mp3(a, t0, secs); pb, _ = mp3(b, t0, secs)
    level = -16.0 - max(0, 20 * np.log10(max(pa, pb) / .97))
    return mp3(a, t0, secs, level)[1], mp3(b, t0, secs, level)[1]


def main():
    TMP.mkdir(parents=True, exist_ok=True)
    from recorded.build import APP
    import re
    trims = {k: float(v) for k, v in re.findall(r'^  (\w+): (-?[\d.]+),', (APP / 'src/constants/styleLoudness.js').read_text(encoding='utf8'), re.M)}
    jobs, rows = [], []
    for s, name, t0 in BANDS:
        n = TMP / f'{s}-new.wav'; o = TMP / f'{s}-old.wav'
        jobs.append(dict(stem=s, packs=['packs'], kit=f'128:{KIT_OF.get(s, 0)}', power=[29, 30], reverb=REVERB, master=dict(trimDb=trims.get(s, 0), warmDb=warmth(s)), seconds=t0 + SECS + 1, out=str(n)))
        jobs.append(dict(stem=LIVE + s, packs=['.work/prod/packs'], kit='128:0', reverb=[.4, .4, .5, .3], seconds=t0 + SECS + 1, out=str(o)))
        rows.append(('band', name, '', o, n, t0, SECS))
    n, o = TMP / 'xs-new.wav', TMP / 'xs-old.wav'
    jobs.append(dict(stem='gen_pop_ballad', packs=['packs'], solo=[9], kit='128:0', reverb=REVERB, seconds=18, out=str(n)))
    jobs.append(dict(stem=LIVE + 'gen_pop_ballad', packs=['.work/prod/packs'], solo=[9], kit='128:0', reverb=[.4, .4, .5, .3], seconds=18, out=str(o)))
    rows.append(('one', 'תופים בבלדת פופ', 'המכה על דופן הסנר', o, n, 4, 12))
    for p, name, score, s, ch in SINGLE:
        st = json.loads((ROOT / f'.work/stems/{s}.json').read_text())
        c = ch or next(int(c) for c, v in st['channels'].items() if v.get('program') == p)
        t0 = max(0, min(e['on'] for e in st['channels'][str(c)]['events']) - .1)
        n = TMP / f'i{p}-new.wav'; o = TMP / f'i{p}-old.wav'
        jobs.append(dict(stem=s, packs=['packs'], solo=[c], power=[29, 30], reverb=REVERB, seconds=t0 + 12, out=str(n)))
        jobs.append(dict(stem=s, packs=['.work/edition-2026-12-22/packs'], solo=[c], reverb=[.4, .4, .5, .3], seconds=t0 + 12, out=str(o)))
        rows.append(('one', name, f'נתת {score}', o, n, t0, 10.5))
    render(jobs)
    data = []
    for kind, name, note, o, n, t0, secs in rows:
        a, b = pair(o, n, t0, secs)
        data.append(dict(kind=kind, name=name, note=note, a=a, b=b))
    page = (Path(__file__).parent / 'before_after.html').read_text(encoding='utf8').replace('/*DATA*/[]', json.dumps(data, ensure_ascii=False))
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(page, encoding='utf8', newline='\n')
    for f in TMP.glob('*.wav'):
        f.unlink()
    print(OUT, f'{OUT.stat().st_size / 1048576:.1f} MB', len(data), 'comparisons')


if __name__ == '__main__':
    main()
