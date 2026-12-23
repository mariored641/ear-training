"""Play a part with an installed commercial instrument, as a yardstick for blind tests. Never a source of samples.

    python recorded/pro.py batch job.json      # {"which": "ezd", "items": [[style, channel, seconds, out.wav, transpose], ...]}
    which: ezd = EZdrummer 3 (channel 9), ezkeys = EZkeys 2, ezbass = EZbass
The plugin streams its library in the background, so every item is played twice and only the second take is kept,
after checking that the first bar is not silent.
"""
import json, sys, time
from pathlib import Path
import numpy as np
import soundfile as sf
from pedalboard import load_plugin
VST = Path('C:/Program Files/Common Files/VST3/Toontrack')
NAMES = {'ezd': 'EZdrummer 3', 'ezkeys': 'EZkeys 2', 'ezbass': 'EZbass'}

def play(which, items):
    pl = load_plugin(str(VST / (NAMES[which] + '.vst3')))
    c = 9 if which == 'ezd' else 0
    keys = range(24, 60) if which == 'ezd' else range(28, 90, 3)
    warm = [(bytes([0x90 | c, k, v]), .1 + .12 * i + .02 * j) for i, k in enumerate(keys) for j, v in enumerate((50, 90, 120))]
    for _ in range(4):                                   # touch every sample, give the streamer time
        pl(warm, duration=6, sample_rate=48000, num_channels=2, reset=False); time.sleep(3)
    for stem, ch, secs, out, shift in items:
        s = json.loads(Path(f'.work/stems/{stem}.json').read_text())
        seq = []
        for e in s['channels'][str(ch)]['events']:
            if e['on'] < secs:
                k = max(0, min(127, e['pitch'] + shift))
                seq += [(bytes([0x90 | c, k, e['vel']]), e['on'] + .05), (bytes([0x80 | c, k, 0]), (e['off'] or e['on'] + .1) + .05)]
        seq.sort(key=lambda m: m[1])
        for take in range(3):
            x = pl(seq, duration=secs + 1.5, sample_rate=48000, num_channels=2, reset=False)
            lv = [round(20 * np.log10(np.abs(x[:, i * 48000:(i + 1) * 48000]).max() + 1e-6)) for i in range(int(secs))]
            time.sleep(1)
            if take and min(lv[:4]) > -40:
                break
        Path(out).parent.mkdir(parents=True, exist_ok=True)
        sf.write(out, x.T[2400:], 48000, subtype='FLOAT')
        print(which, stem, 'peak per second', lv, flush=True)

if __name__ == '__main__':
    d = json.loads(Path(sys.argv[2]).read_text())
    play(d['which'], d['items'])
