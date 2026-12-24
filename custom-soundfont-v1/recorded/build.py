"""Build the library.

    python recorded/build.py                    # everything listed here -> .work/next
    python recorded/build.py 0:32 128:0         # some packs
    python recorded/build.py --level 0:32       # build, measure against the installed pack, store the trim, rebuild
    python recorded/build.py --install          # .work/next -> packs/, manifest.json (shipping step, after listening)

Balance: --level puts a rebuilt instrument exactly where the installed one sits, measured on the parts the app really plays
(recorded/calibrate.py). tools/roles.py shows every part's place in the mix. The whole library sits HEADROOM dB below full level,
and the app's master bus gives that back without clipping. Trims live in recorded/levels.json.
"""
import argparse, hashlib, json, os, re, sys, time
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
NEXT, PACKS, OLD = ROOT / '.work/next', ROOT / 'packs', ROOT / '.work/edition-2026-12-22/packs'
LEVELS = Path(__file__).parent / 'levels.json'
HEADROOM = 3.5

APP = Path(os.environ.get('CSF_REPO_ROOT') or ROOT.parent)


def kits():
    """Which kit each style plays: the app's own table, so tools and app can never disagree."""
    text = (APP / 'src/constants/drumKits.js').read_text(encoding='utf8')
    number = {n: int(v) for n, v in re.findall(r'^  ([A-Z]+): (\d+),', text, re.M)}
    return {s: number[k] for s, k in re.findall(r'^  (\w+): KIT\.([A-Z]+),', text, re.M)}


KIT_OF = kits()


def D(fn):
    return lambda: getattr(__import__('recorded.drums', fromlist=['x']), fn)().patch


def M(key):
    return lambda: __import__('recorded.melodic', fromlist=['x']).BUILD[key]().p


def S(key):
    return lambda: __import__('recorded.synths', fromlist=['x']).BUILD[key]().p


def G(n):
    return lambda: getattr(__import__('recorded.guitars', fromlist=['x']), f'build_{n:03d}')()


REC, SYN = 'CC0 recording', 'our synthesis'
# key: (recipe, name, family, how it was made, what it is, CC0 source ids from sources.json)
LIB = {
    '0:0': (M('0:0'), 'Studio Grand', 'piano', REC, 'Steinway B, three dynamics, each matched to how a grand opens up with force', ['vcsl']),
    '0:3': (M('0:3'), 'Upright Piano', 'piano', REC, 'Knight upright, two dynamics, felt-like damper release', ['pianos']),
    '0:4': (S('0:4'), 'Tine Electric Piano', 'keys', SYN, 'Tine and tone bar in front of a magnetic pickup', []),
    '0:16': (S('0:16'), 'Drawbar Organ', 'keys', SYN, 'Tonewheels, contact clicks, scanner chorus, slow rotary speaker', []),
    '0:18': (S('0:18'), 'Rock Organ', 'keys', SYN, 'Tonewheels through a driven, fast rotary speaker', []),
    '0:24': (G(24), 'Nylon Guitar', 'guitar', REC, 'Classical guitar, finger and soft pick', ['meta-nylon']),
    '0:25': (M('0:25'), 'Steel Acoustic Guitar', 'guitar', REC, 'Strummed steel-string, every fret, two takes left and right like a doubled part', ['meta-steel']),
    '0:26': (G(26), 'Jazz Guitar', 'guitar', REC, 'Archtop pickup through our small amplifier model, plus its microphone', ['archtop']),
    '0:27': (G(27), 'Clean Guitar', 'guitar', REC, 'Hollow body through our open-back amplifier model', ['hollow']),
    '0:28': (G(28), 'Muted Guitar', 'guitar', REC, 'Damped strings, four takes per note', ['hollow', 'emily']),
    '0:29': (G(29), 'Overdrive Guitar', 'guitar', REC, 'Direct guitar through our British amplifier model; whole power chords on keys 88-111', ['fsbs-direct']),
    '0:30': (G(30), 'Distortion Guitar', 'guitar', REC, 'Direct guitar through our high-gain amplifier model; whole power chords on keys 88-111', ['fsbs-direct']),
    '0:32': (M('0:32'), 'Upright Bass', 'bass', REC, '1958 double bass, four finger dynamics, up to three takes', ['upright']),
    '0:33': (M('0:33'), 'Finger Bass', 'bass', REC, 'Jazz bass, tube DI and miked amplifier, every fret', ['meta-bass']),
    '0:34': (M('0:34'), 'Pick Bass', 'bass', REC, 'The same bass played with a pick', ['meta-bass']),
    '0:48': (M('0:48'), 'String Section', 'pad', REC, 'Violin and cello sections in our hall', ['vsco']),
    '0:50': (S('0:50'), 'String Machine', 'pad', SYN, 'Drifting oscillators through a three-phase ensemble', []),
    '0:89': (S('0:89'), 'Warm Pad', 'pad', SYN, 'Ten detuned oscillators, sub, ensemble and hall', []),
    '0:105': (M('0:105'), 'Banjo', 'guitar', REC, 'A real banjo, note by note, up to four takes per key, with a metal finger pick', ['ganjo', 'banjo-pick']),
    '0:106': (M('0:106'), 'Mandolin', 'guitar', REC, 'Short steel strings in pairs on a small body, for bluegrass chops', ['strumstick', 'banjo-pick']),
    '0:107': (M('0:107'), 'Pedal Steel', 'guitar', REC, 'Solid-body guitar under a volume pedal; keys 0-39 slide down onto the note, 96-127 slide up', ['fsbs-direct']),
    '128:0': (D('studio'), 'Studio Kit', 'drums', REC, 'Boston studio kit, more kick and close snare, short cross-stick, every General MIDI key', ['jazzkit', 'vcsl']),
    '128:16': (D('rock'), 'Rock Kit', 'drums', REC, '24-inch kick, snare and toms hit hard in a room, Boston hats and cymbals', ['rockkit', 'jazzkit', 'vcsl']),
    '128:32': (D('jazz'), 'Jazz Kit', 'drums', REC, 'Boston studio jazz kit, sticks, up to 23 snare takes', ['jazzkit', 'vcsl']),
    '128:40': (D('brush'), 'Brush Kit', 'drums', REC, 'Brushes: taps, slaps and real circular stirs', ['brushkit', 'jazzkit', 'vcsl']),
    '128:48': (D('latin'), 'Latin Kit', 'drums', REC, 'Light kit, full percussion, hand technique on congas and bongos', ['jazzkit', 'vcsl']),
}
# Instruments of the 2026-12-22 edition that no catalogue style plays (choir: one) and that are already ours: synthesis, or CC0 brass.
KEEP = ('0:2', '0:5', '0:7', '0:11', '0:14', '0:35', '0:36', '0:38', '0:52', '0:61', '128:24')


def trims():
    return json.loads(LEVELS.read_text()) if LEVELS.exists() else {}


def file_of(key):
    b, p = map(int, key.split(':'))
    return f'{b:03d}-{p:03d}.sf3'


def build(key, extra=0.0):
    from generator.sf3 import validate_sf3, write_sf3
    import warnings
    t = time.time()
    patch = LIB[key][0]()
    patch.bank, patch.program = map(int, key.split(':'))
    patch.name = LIB[key][1][:20]
    patch.gain_db += trims().get(key, 0.0) + extra
    NEXT.mkdir(parents=True, exist_ok=True)
    with warnings.catch_warnings(record=True) as w:
        warnings.simplefilter('always')
        info = write_sf3(patch, NEXT / file_of(key))
    clipped = [str(x.message).split('shifted')[-1][:40] for x in w if 'shifted' in str(x.message)]
    errs = validate_sf3(NEXT / file_of(key))
    if errs:
        raise SystemExit(f'{key}: {errs[:4]}')
    print(f'{key:7} {LIB[key][1]:22} {info["bytes"] / 1024:6.0f} KB  {info["samples"]:3d} streams {len(patch.zones):5d} zones  {time.time() - t:4.0f} s' + (f'  NO HEADROOM:{clipped[0]}' if clipped else ''), flush=True)
    return NEXT / file_of(key)


MAX_STEP = 15.0                               # dB; more than this in one step is a fault, not a balance
SIBLING = {'0:107': '0:27', '0:106': '0:25', '0:3': '0:0', '0:16': '0:18'}           # no style of its own yet: level it on a relative's parts


def level(key):
    from recorded.calibrate import compare
    import numpy as np
    from recorded.calibrate import integrated, parts
    from recorded.play import render_many
    twin = SIBLING.get(key)
    # Sit where the installed edition sits. Its balance was checked part by part against the live app (tools/roles.py).
    ref = PACKS / file_of(twin or key)
    for _ in range(2):
        if twin:
            new, todo = str(build(key)), parts(int(twin.split(':')[1]), limit=8)
            r = render_many([x for _, ev in todo for x in ((new, key, {'events': ev, 'dry': True}), (str(ref), twin, {'events': ev, 'dry': True}))])
            res = {s: (integrated(r[2 * i]), integrated(r[2 * i + 1])) for i, (s, _) in enumerate(todo)}
        else:
            res = compare(key, str(build(key)), str(ref))
        if key.startswith('128'):
            kit = int(key.split(':')[1])
            res = {s: v for s, v in res.items() if KIT_OF.get(s, 0) == kit} or res
        d = float(np.median([b - a for a, b in res.values()]))
        print(f'        {key} off by {-d:+.1f} dB over {len(res)} parts', flush=True)
        if abs(d) < .3:
            break
        if abs(d) > MAX_STEP:
            raise SystemExit(f'{key}: {d:+.1f} dB is no balance correction. Check the reference and the recipe; nothing was stored.')
        t = trims(); t[key] = round(t.get(key, 0.0) + d, 2); LEVELS.write_text(json.dumps(t, indent=1, sort_keys=True))


def adopt(data):
    """Bring a finished pack of the 2026-12-22 edition into this one: swap the reverb and chorus sends back (the old writer
    had generators 15 and 16 reversed) and take HEADROOM off every zone, like all the other instruments."""
    b = bytearray(data)
    at = b.index(b'igen') + 8
    size = int.from_bytes(b[at - 4:at], 'little')
    more = round(HEADROOM * 10 / .4)                                  # centibels as FluidSynth stores them
    lowered = zones = 0
    for i in range(at, at + size - 4, 4):
        op = int.from_bytes(b[i:i + 2], 'little')
        if op in (15, 16):
            b[i:i + 2] = (31 - op).to_bytes(2, 'little')
        elif op == 48:
            b[i + 2:i + 4] = min(1440, int.from_bytes(b[i + 2:i + 4], 'little') + more).to_bytes(2, 'little')
            lowered += 1
        zones += op == 53
    if lowered != zones:
        raise SystemExit(f'{zones - lowered} zones without an attenuation to change')
    return bytes(b)


def install():
    """.work/next + the kept instruments -> packs/ and manifest.json. generator/masters.json then protects all of it."""
    from generator.sf3 import validate_sf3
    old = json.loads((OLD / 'manifest.json').read_text(encoding='utf8'))
    packs, masters = {}, {}
    todo = [(k, (NEXT / file_of(k)).read_bytes(), dict(name=v[1], family=v[2], role=v[2], method=v[4], made=v[3], sources=v[5], edition='2026-12-23')) for k, v in LIB.items()]
    for k in KEEP:
        e = old['packs'][k]
        todo.append((k, adopt((OLD / e['file']).read_bytes()), dict(name=e['name'], family=e['family'], role=e['role'], method=e['method'],
                     made=REC if k == '0:61' else SYN, sources=['vsco'] if k == '0:61' else [], edition=e.get('edition', '2026-12-20'))))
    for k, data, info in sorted(todo, key=lambda x: tuple(map(int, x[0].split(':')))):
        f = PACKS / file_of(k)
        tmp = f.with_suffix('.tmp'); tmp.write_bytes(data)
        errs = validate_sf3(tmp)
        if errs:
            raise SystemExit(f'{k}: {errs[:3]}')
        tmp.replace(f)
        packs[k] = dict(file=f.name, bytes=len(data), **info)
        masters[k] = dict(packs[k], sha256=hashlib.sha256(data).hexdigest())
    known = {e['file'] for e in packs.values()}
    extra = [f.name for f in PACKS.glob('*.sf3') if f.name not in known]
    if extra:
        raise SystemExit(f'packs/ holds files that are in no list: {extra}')
    write = lambda p, x: p.write_text(json.dumps(x, ensure_ascii=False, indent=2) + '\n', encoding='utf8', newline='\n')
    write(PACKS / 'manifest.json', dict(version=old['version'], source='custom-soundfont-v1/recorded', packs=packs))
    write(ROOT / 'generator/masters.json', masters)
    print(f'{len(packs)} packs, {sum(p["bytes"] for p in packs.values()) / 1048576:.1f} MB')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('keys', nargs='*'); ap.add_argument('--level', action='store_true'); ap.add_argument('--install', action='store_true')
    a = ap.parse_args()
    for k in a.keys or ([] if a.install else LIB):
        (level if a.level else build)(k)
    if a.install:
        install()
