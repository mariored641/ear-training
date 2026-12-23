"""Who is how loud? Loudness of every part against its whole band, in every style, for two sets of packs.

    python tools/roles.py [old_packs_folder] [style,style,...]      # default: packs/ against .work/next

A rebuilt instrument must keep its place: more than 2 dB away from the approved mix is a mistake, not a taste.
"""
import collections, json, sys
from pathlib import Path
import numpy as np
import soundfile as sf
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT)); sys.path.insert(0, str(ROOT / 'tools'))
from recorded.build import KIT_OF
from recorded.calibrate import integrated
from loudness import REVERB, render
WORK = ROOT / '.work/roles'


def main(old, styles):
    jobs, meta = [], []
    for s in styles:
        channels = json.loads((ROOT / f'.work/stems/{s}.json').read_text())['channels']
        for tag, folder in (('old', old), ('new', '.work/next')):
            for ch in [None, *map(int, channels)]:
                out = WORK / f'{s}-{ch}-{tag}.wav'
                job = dict(stem=s, packs=['packs', folder], kit=f'128:{KIT_OF.get(s, 0)}', power=[29, 30], reverb=REVERB, seconds=24, out=str(out))
                jobs.append(job if ch is None else dict(job, solo=[ch]))
                meta.append((s, ch, tag, out, None if ch is None else f'kit {KIT_OF.get(s, 0)}' if ch == 9 else f"0:{channels[str(ch)]['program']}"))
    render(jobs)
    level = {}
    for s, ch, tag, out, _ in meta:
        x, sr = sf.read(out)
        level[s, ch, tag] = integrated(x)
        out.unlink()
    moved = collections.defaultdict(list)
    for s, ch, tag, _, name in meta:
        if tag == 'new' and ch is not None:
            a, b = (level[s, ch, t] - level[s, None, t] for t in ('old', 'new'))
            if a > -30:
                moved[name].append((b - a, s, a, b))
    for name, rows in sorted(moved.items(), key=lambda x: (x[0][0] == 'k', int(x[0].replace(':', ' ').split()[-1]))):
        far = ', '.join(f'{s} {a:.0f} > {b:.0f}' for d, s, a, b in sorted(rows, key=lambda r: -abs(r[0])) if abs(d) > 2)
        print(f'{name:8} median {np.median([r[0] for r in rows]):+.1f} dB over {len(rows)} parts' + (f'   moved: {far}' if far else ''))


if __name__ == '__main__':
    a = sys.argv[1:]
    every = sorted(p.stem for p in (ROOT / '.work/stems').glob('*.json') if not p.stem.startswith('zz'))
    main(a[0] if a else 'packs', a[1].split(',') if len(a) > 1 else every)
