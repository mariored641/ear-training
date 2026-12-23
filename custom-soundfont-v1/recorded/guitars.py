"""Build individual CC0 guitar packs: python recorded/guitars.py 0:25 0:26"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from functools import lru_cache
import hashlib
import sys
import time

import numpy as np
import soxr
from scipy import signal

if __package__ in (None, ''):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from recorded import amp, lib as L
from recorded.lib import ROOT, SRC, R, Sample, Zone, Patch, Reel, eq, rms, lin, db, loud, hz
from generator import sf3

CACHE = ROOT / '.work/guitars-cache'
OUT = ROOT / '.work/next'
RATE = 22050


@dataclass(frozen=True)
class Tone:
    name: str
    budget: int
    sources: tuple
    method: str
    gain: float
    release: float
    send: float
    length: float
    splits: tuple
    bands: tuple
    # Cabinet, input drives, interstage gain, reflected level
    amp: tuple = ()
    quality: float = 4.


TONE = {
    24: Tone('Nylon Guitar', 700, ('meta-nylon',), 'Finger and soft pick, stereo body',
             -.25, .28, .10, 2.65, (76,),
             (('hp', 65), ('bell', 295, 1.3, -2), ('high', 1300, -2.8))),
    25: Tone('Steel Guitar', 900, ('meta-steel',), 'First position, three pick dynamics, stereo body',
             .87, .215, .09, 2.54, (75, 93),
             (('hp', 67), ('bell', 255, .86, -3.4), ('bell', 1100, 1, 1.6), ('high', 3500, 4.2))),
    26: Tone('Jazz Archtop', 700, ('archtop',), 'Pickup through small combo with acoustic spot mic',
             5.71, .27, .08, 3.04, (49, 77),
             (('hp', 64), ('bell', 300, 1.46, -2), ('low', 390, 3), ('high', 800, -7.8), ('high', 1600, -7), ('lp', 3800)),
             ('combo', (.72, .92, 1.14), 1.05, -29)),
    27: Tone('Glass Clean', 750, ('hollow',), 'Green hollow body, open combo and short room',
             .98, .36, .12, 3.64, (83,),
             (('hp', 65), ('bell', 530, 1.1, -2.3), ('high', 1500, 5.4)),
             ('open', (.88, 1.32), 1.05, -23)),
    28: Tone('Muted Guitar', 400, ('hollow', 'emily'), 'Staccato pickup with real damped string attacks',
             2.98, .17, .07, .36, (),
             (('hp', 77), ('bell', 373, 1.5, -2.6), ('bell', 160, 1.3, .9), ('low', 450, 2), ('high', 1350, 4.4)),
             ('open', (1.38, 1.52, 1.63, 1.72), 1.22, -24), 5.),
    29: Tone('British Crunch', 750, ('fsbs-direct',), 'Bridge pickup and downstrokes into a shared British stack',
             4.50, .25, .07, 3.48, (80,),
             (('hp',62), ('bell',205,1.3,-3.0), ('bell',330,1.2,1.5), ('bell',930,1.1,-2.5), ('high',2100,3.2), ('bell',4700,.9,3.5),
              ('low',430,1.8), ('bell',1200,.65,-2.4)),        # warmer: half of the way to the balance the owner rated 8
             ('brit', (1.32,3.85), 2.14, -20)),
    30: Tone('Heavy Rhythm', 1000, ('fsbs-direct',), 'Damped bridge pickup and downstrokes into a closed 4x12',
             5.02, .25, .05, 3.48, (92,),
             (('hp',63), ('low',180,.8), ('bell',420,1.1,1.8), ('bell',900,1.1,-3.2), ('bell',1420,1.2,-1.5), ('bell',5000,.85,6.0)),
             ('closed', (3.5,5.25), 2.94, -20)),
    105: Tone('Five String', 400, ('meta-steel','freesound-9036'),
              'Steel, split bridge, resonant head and CC0 MisterTood 9036 pick',
              3.36, .205, .09, .92, (),
              (('hp', 85), ('bell', 3720, 1.95, -1.5)), quality=4.),
}

# Split at exact string boundaries for steel, even when a fret is closer on another string.
STEEL = ((40, 42, 40), (43, 44, 43), (45, 47, 45), (48, 49, 48),
         (50, 52, 50), (53, 54, 54), (55, 56, 55), (57, 58, 57), (59, 60, 59), (61, 63, 62),
         (64, 66, 64), (67, 71, 69), (72, 76, 74))
ROOTS = {
    24: (40, 45, 50, 53, 55, 58, 60, 62, 64, 67, 71, 75, 79),
    26: (40, 45, 51, 54, 57, 60, 63, 66, 69, 72, 75, 78, 84),
    27: (40, 43, 45, 48, 50, 53, 55, 57, 59, 62, 64, 67, 69, 71, 75, 79),
    28: tuple(k for k in range(40, 75, 2) if k != 66),          # the recorded F#4 has almost no fundamental
    29: (40, 41, 45, 48, 50, 52, 55, 59, 61, 64, 67, 71, 74),
    30: (40, 41, 45, 48, 50, 52, 55, 59, 61, 64, 67, 71, 74),
    105: tuple(range(40,85,3)),
}


def ranges(p):
    if p == 25:
        rows = list(STEEL)
    else:
        keys = ROOTS[p]
        cuts = [0] + [(a+b)//2+1 for a,b in zip(keys, keys[1:])] + [128]
        rows = [(a,b-1,k) for a,b,k in zip(cuts,cuts[1:],keys)]
    return [(0 if i == 0 else a, 127 if i == len(rows)-1 else b, k)
            for i,(a,b,k) in enumerate(rows)]


def note(k, shift=1, sharp='b'):
    names = 'c db d eb e f gb g ab a bb b' if sharp == 'b' else 'C C# D D# E F F# G G# A A# B'
    return names.split()[k%12].replace('#', sharp) + str(k//12-shift)


def files(p, k, layer):
    base = SRC / TONE[p].sources[0]
    if p in (24,25):
        string = next(s for root,s in [(64,'HighE'),(59,'B'),(55,'G'),(50,'D'),(45,'A'),(40,'LowE')] if k>=root)
        pattern = f'*_String{string}_Vel0{layer+1}*_{note(k,1,"s")}_01.wav'
        return [next(base.glob(pattern))]
    if p == 26:
        stem = f'{note(k)}_vl{(1,2,3)[layer]}_rr{(3,1,2)[layer]}'
        return [base / 'Samples' / ch / f'{stem}_{i}.wav' for ch,i in [('electric',2),('acoustic',1)]]
    if p == 27:
        return [base / 'Samples/green/ord' / f'twang_{note(k,0)}_{("mf","f")[layer]}_rr{layer+1}.wav']
    if p == 28:
        return [base / 'Samples/green/stac' / f'staccato_{note(k,0)}_rr{1+layer}.wav',
                SRC / 'emily/noises' / f'muted{1+(k-40)//8}_rr{1+layer}.wav']
    raise KeyError(p)


def onset(x):
    """Walk back only to the beginning of the pick, never a preceding handling sound. When the pick rests on the string for
    more than 5 ms before it lets go, start 3 ms before the release instead: every note must speak at once."""
    a = np.abs(x[:int(.19*R)])
    if a.ndim == 2:
        a = a.max(axis=1)
    i = int(np.argmax(a > .058 * a.max()))
    e = np.sqrt(np.convolve(a**2, np.ones(66)/66, 'same'))
    j = int(np.argmax(e >= .3*e.max()))
    if j-i > .005*R:
        return j-int(.003*R)
    return max(0, i - 24)


def prepare(p, k, layer, paths):
    t = TONE[p]
    x = L.load(paths[0], dur=t.length+.55)
    i = onset(x)
    x = x[i:]
    if p == 26:
        mic = L.load(paths[1], dur=t.length+.55)[i:]
        mic = eq(mic, ('hp', 270), ('lp', 7200))
        n = min(len(x),len(mic))
        x = x[:n] + mic[:n] * (.158*rms(x[:8800])/rms(mic[:8800]))

    x = eq(x, ('hp', 43))
    short = p==28
    at, dur = (.008,.117) if short else (.06,.5)
    cents = L.cents_off(x, k, at, dur, span=105)
    x = L.retune(x, cents)
    if t.amp:
        cab, drives, cascade, air = t.amp
        pre = ()
        if p == 28:
            chuck = L.load(paths[1],dur=.12)
            chuck = eq(chuck[onset(chuck):], ('hp', 820), ('lp', 5800))
            chuck = L.decay_to(chuck, .012, .092)
            x[:len(chuck)] += chuck * (.18*rms(x[:2205])/rms(chuck[:2205]))
        y = amp.amplify(x,cab,drives[layer],cascade,air,pre)
        x = y
    x = eq(x, *t.bands)
    if p in (27,28):
        # Reduce the spread in pick colour between strings. Measure the body
        # and upper mids separately, so a bright click cannot mask a dull note.
        body = x[:int(.095*R)]
        presence = eq(body, ('hp', 1500, 4), ('lp', 4300, 4))
        mid = eq(body, ('lp', 1300, 4))
        target = {27:-4,28:-3}[p]
        tilt = np.clip((target-db(rms(presence)/rms(mid)))*.68, -5, 6)
        x = eq(x, ('high', 1500, tilt))
    if p in (26,28):
        # Preserve the nail/pick without brightening the sustained chord.
        pick = eq(x, ('hp', 2050), ('lp', 3300))
        age = np.arange(len(x))/R
        x += pick * (2.3 if p==26 else 1.75) * np.exp(-age/(.008 if p==26 else .012))
    if short:
        x = L.decay_to(x,.068,.405)
    x *= .16/rms(x[:4400])
    x = L.comp(x, -15, 2.35, 6, 125, wet=.68)
    x = L.transient(x, attack={24:-.7,25:1,26:1.1,28:1.35}.get(p,0))
    x = eq(x, ('hp',38), ('lp',9100,6))
    x = x[onset(x):]
    x[:20] *= np.linspace(0,1,20).reshape((-1,)+(1,)*(x.ndim-1))
    # Re-check after clipping/filtering, where a different harmonic may dominate.
    delta = L.cents_off(x,k,at,dur,span=30)
    if abs(delta) > .4:
        x = L.retune(x,delta)
    if abs(cents)>65 or abs(delta)>8:
        print(f'  check {k}/{layer}: {cents:+.1f}c, post {delta:+.1f}c')
    return x


def voice(p,k,layer):
    paths = files(p,k,layer)
    t = TONE[p]
    digest = hashlib.sha256(repr((p,k,layer,t.length,t.bands,t.amp)).encode())
    for path in paths:
        digest.update(path.read_bytes())
    for source in (amp.__file__,L.__file__):
        digest.update(Path(source).read_bytes())
    digest.update(Path(__file__).read_bytes().split(b'def onset(')[1].split(b'def voice(')[0])
    path = CACHE / (digest.hexdigest()+'.npy')
    if path.exists():
        return np.load(path)
    x = prepare(p,k,layer,paths)
    CACHE.mkdir(exist_ok=True,parents=True)
    np.save(path,x)
    return x

def balance(p,x):
    """Final tone: a smooth curve fitted on the parts the app plays (tools in recorded/tonefit.py). The goal is the balance of
    the versions the owner rated 7 to 9 on 2026-12-22."""
    curve = L.CURVES.get(f'0:{p}')
    return x if curve is None else L.tone_curve(x,curve,L.THIRD)


# Least share of the fundamental in the loudness of a note, and the most to add for it, in dB. See _body().
BODY = {27: (-11.,5.), 28: (-12.,18.)}


def _body(p,x,k):
    """Give each note its own fundamental. The tone curves are fitted on parts that mostly sit on the low strings, and what
    they take out at 250-600 Hz there is the body of the high notes: muted notes came out 8 to 26 dB thinner than the version
    the owner rated 9, which a reggae skank showed at once."""
    if p not in BODY or k < 52:
        return x
    goal,left = BODY[p]
    f = hz(k)
    for _ in range(2):
        m = L.mono(x)
        i = int(np.argmax(np.abs(m) > .1*np.abs(m).max()))
        s = m[i:i+int(.35*R)]
        fr = np.fft.rfftfreq(1<<16,1/R)
        power = np.abs(np.fft.rfft(s,1<<16))**2/(1<<15)/len(s)
        share = 10*np.log10(power[(fr >= .7*f) & (fr < 1.45*f)].sum()+1e-14)-loud(s,.2)
        more = float(np.clip(goal-share,0,left))
        left -= more
        x = eq(x,('bell',1.1*f,1.,more))
    return x


def sustain(x,k,length,rate=RATE,*,chord=False):
    """Crossfade the last clean cycles into a phase-matched periodic continuation.

    Fit complex harmonics to the recorded string, with an integer cycle count in
    the loop. Short loops here contain no detuned partials or repeated pick noise.
    The SF volume envelope takes over at the end of the crossfade.
    """
    x = soxr.resample(x,R,rate,'VHQ')
    end = min(len(x)-int(.10*rate),int(length*rate))
    f = hz(k)*(.5 if chord else 1.)
    # Keep the release of a short original take out of the fit.
    window = int(.095*rate)
    floor = rms(x[:window])*lin(-36)
    while end > int((3.03 if chord else 1.15)*rate) and rms(x[end-window:end]) < floor:
        end -= window//2
    cycles = np.arange(5, int(.11*f)+6)
    frames = np.rint(cycles*rate/f).astype(int)
    best = np.argmin(abs(cycles*rate/frames-f))
    size = frames[best]
    pitch = rate*cycles[best]/size
    cross = int(.128*rate)
    t = np.arange(-cross,size+768)/rate
    y = np.zeros(len(t))
    w = np.hanning(cross)
    src = x[end-cross:end]*w
    for h in range(1,min(30 if chord else 15,int(8100/f))+1):
        osc = np.exp(2j*np.pi*h*pitch*t)
        c = np.vdot(osc[:cross],src)*2/w.sum()
        y += (c*osc).real
    tail = rms(x[end-window:end])
    slope = np.clip(db(rms(x[end-6*window:end-5*window])/tail)/(.475), 5., 14.)
    y *= np.clip(tail/rms(y[:cross]),.55,1.45)
    y *= 10**(-slope*np.minimum(t,0)/20)
    fade = np.sin(np.linspace(0,np.pi/2,cross))**2
    y[:cross] = y[:cross]*fade + x[end-cross:end]*(1-fade)
    return np.r_[x[:end-cross],y], (end,end+size), dict(
        hold=end/rate, decay=100/slope, sustain_db=-100, key_decay=100)


def _alternates(n):
    # Deal in small blocks so the shared helper's generator-count safeguard
    # doesn't coarsen a full keyboard of three-step stripes.
    block = n*6
    return [(i,vel) for v in range(0,128,block)
            for i,vel in L.stripes(v,min(v+block-1,127),n,3)]


def dynamics(p):
    if p == 28:
        return _alternates(4)
    out = []
    start = 0
    for i,v in enumerate(TONE[p].splits):
        if start <= v-7:
            out.append((i,(start,v-7)))
        out.extend((i+j,r) for j,r in L.stripes(v-6,v+5,2,3))
        start = v+6
    out.append((len(TONE[p].splits),(start,127)))
    return out


def level(x,p):
    # Blend two time scales so short skanks and held chords share the same balance.
    avg = .56*loud(x,.085)+.44*loud(x,.26)
    return -17.5-avg



# Low E's attack bend becomes a sustained pitch error when played below the
# instrument. These are cents measured through FluidSynth, by layer and last
# affected key. Keep the adjustment identical on the mid and stereo side.
_BASS_TRIM = {
    (25,2): ((38,-4),),
    (26,2): ((28,-6),(35,-4)),
    (27,1): ((28,-5),(33,-3)),
    (28,0): ((27,-17),(31,-13),(35,-10),(41,-7)),
    (28,1): ((39,-1),(41,8)),
    (28,2): ((38,0),(39,-3)),
    (28,3): ((41,-8),),

}


def tuned_ranges(p,k,layer,lo,hi,vel):
    if k == 40:
        if p == 28:
            # Use the more stable of the staccato takes for bass extensions.
            if not layer:
                for end,adjust in _BASS_TRIM[p,layer][:-1]:
                    yield (lo,end),adjust,[(0,127)]
                    lo = end+1
                yield (lo,38),-8,[(0,127)]
            lo = 39
        for end,adjust in _BASS_TRIM.get((p,layer),()):
            if end >= lo:
                yield (lo,min(hi,end)),adjust,vel
                lo = end+1
    if lo<=hi:
        adjust = 0
        if p==28 and k==48 and layer!=3:
            adjust = -4
        yield (lo,hi),adjust,vel


@lru_cache(None)
def _impact(index):
    """Only the brief high-passed CC0 pick. Never use its pitched sustain."""
    src = L.mono(L.load(SRC/'banjo-pick/9036.mp3'))
    a = round((2.51,2.81,5.88,6.19)[index]*R)
    z = eq(src[a:a+round(.109*R)], ('hp',1300))
    z = z[max(0,np.argmax(abs(z)>.14*max(abs(z)))-30):]
    return z/max(abs(z))*np.exp(-np.arange(len(z))/(.021*R))


def _bell(x,f,q,g):
    return x + (lin(g)-1)*signal.lfilter(*signal.iirpeak(f,q,fs=R),x)


def _bridge(k,rr,t):
    # Port of audition/build.py's split bridge & membrane, at 44.1 kHz.
    rng = np.random.default_rng(179+k+rr*149)
    f = hz(k)
    x = np.zeros_like(t)
    pos = .105+rng.uniform(-.016,.016)
    phase_time = 2*np.pi*(t+.00033*(1-np.exp(-t/.018)))
    for h in range(1,int(11300/f)):
        freq = f*h*np.sqrt(1+.000021*(h*h-1))
        g = .65+1.3*np.exp(-((freq-520)/235)**2)+1.7*np.exp(-((freq-1960)/1100)**2)
        a = np.sin(np.pi*pos*h)*g/h**1.25
        phi = freq*phase_time
        ring = .83*np.exp(-t*(10+.0025*freq))+.17*np.exp(-t*(2.9+.001*freq))
        x += a*(np.sin(phi)+.24*np.sin(phi*1.0019+.35))*ring
    noise = rng.normal(size=len(t))
    def bp(low,high):
        return signal.sosfilt(signal.butter(2,(low,high),'bandpass',fs=R,output='sos'),noise)
    for freq,tau,a in [(374,.052,.13),(510,.029,.08),(890,.022,.11),(1580,.016,.13),
                       (2490,.015,.11),(3250,.011,.09)]:
        x += a*np.sin(2*np.pi*freq*t)*np.exp(-t/tau)
    x = x*(1-np.exp(-t/.0005))+.26*bp(1700,10000)*np.exp(-t/.0032)
    pick = _impact((k+rr)%4)
    x[:len(pick)] += .63*pick
    x += .18*bp(550,3450)*np.exp(-t/.017)
    return _bell(_bell(x,2000,1,3.2),510,1.6,2.6)


def _banjo_voice(k,rr):
    # Use neighbouring real plucks for the three fingers, not pitch-jittered clones.
    source = k+(0,-1,1)[rr]
    path = files(25,source,2 if rr!=1 else 1)[0]
    dry = L.mono(L.load(path,dur=1.65))
    dry = dry[onset(dry):]
    dry = L.retune(dry,100*(source-k)+L.cents_off(dry,source))
    n = round(R*TONE[105].length)
    t = np.arange(n)/R
    x = eq(L.pad_to(dry,n)[:n], ('hp',290,1))
    for band in [(375,5,3),(580,3,4),(1100,3,-3),(1870,1.6,5),(2750,2,3),(4050,2,-2)]:
        x = _bell(x,*band)
    x *= np.exp(-t*5.9)
    y = _bridge(k,rr,t)
    m = .097*x/rms(x[:5512])+.059*y/rms(y[:5512])
    m = eq(m,*TONE[105].bands)
    # The steel source is mellower than a bridge pluck. Recover the zing
    # after the impact, keeping the fast-roll glare notch in both paths.
    ring = eq(m, ('low',550,-1.3), ('high',930,2.85), ('bell',1850,1.55,-1.8),
              ('high',3100,1.3), ('high',8900,4.8))
    w = .5-.5*np.cos(np.pi*np.clip((t-.004)/.012,0,1))
    ring += np.clip((t-.07)/.13,0,1)*(eq(ring, ('bell',5500,2.4,-4), ('high',7500,3.8), ('bell',3350,1.7,1.6),
                                            ('bell',1290,1.3,2.2), ('low',450,-1))-ring)
    m = .89*(1-w)*eq(m, ('bell',630,1.6,1.9))+w*ring*np.exp(-.39*t)
    m += .055*amp.room(m,3)
    m = L.retune(m,L.cents_off(m,k,.036,.19))
    return L.cut(m,0,TONE[105].length,fade=.085,lead=.00022)


def _banjo():
    t = TONE[105]
    reel = Reel('bjo',quality=t.quality,rate=R,channels=1,gap=.035)
    hits = []
    for lo,hi,k in ranges(105):
        count = 3 if 58<=k<=76 else 1
        for rr in range(count):
            m = _banjo_voice(k,rr)
            gain = level(m,105)
            m = L.limit(m,-1.65-t.gain-gain,look=.8,rel=7)
            gain = min(level(m,105),-1.5-t.gain-db(max(abs(m))))
            if k<58:
                gain -= .78
            bins = _alternates(count) if count>1 else [(0,(0,127))]
            hits.append((reel.add(m),k,(lo,hi),gain,[v for i,v in bins if rr==i]))
    zones = []
    for h,k,keys,gain,vs in hits:
        # Compensate the time-stretched bridge snap on the far extensions.
        sections = [(keys,-4 if k==79 else -2 if k==82 else 0)]
        if k==40:
            sections = [((0,27),10),((28,30),4),((31,keys[1]),0)]
        for v in vs:
            for span,trim in sections:
                zones.extend(reel.zones(h,key=span,vel=v,gain_db=gain,tune_cents=(60-k)*100+trim,
                         scale_tuning=100,one_shot=False,release=t.release,reverb=t.send,
                         attack=.00065,cutoff_hz=13200,vel_to_cutoff_cents=-1850))
    return Patch(0,105,t.name,zones,quality=t.quality,gain_db=t.gain)



# MIDI 88..111 are E2..D#4 power chords. Each anchor covers +/-1 semitone.
POWER_ROOTS = tuple(range(41,64,3))
STRINGS = ((40,41),(45,48),(50,52),(55,),(59,61),(64,67,71,74,77))
POWER_GAIN = {29:4.8,30:5.06}
WORKING = {29:4.1,30:4.24}


@lru_cache(None)
def _direct_file(k,rr,soft):
    directory = SRC/'fsbs-direct/samples/bridge'
    takes = sorted(directory.glob(f'{note(k,1,"#")}_s*.wav'))
    group = [f for f in takes if ('soft' in f.name)==soft]
    return (group or takes)[rr%len(group or takes)]


@lru_cache(maxsize=32)
def _direct(path,source):                       # notes start at the release of the pick, see onset()
    x = L.load(path,dur=6.3)
    x = eq(x[onset(x):], ('hp',45))
    x = L.retune(x,L.cents_off(x,source))
    return x/rms(x[880:6700])


def _strings(k,rr,power,soft):
    if not power:
        return [(k,k,_direct_file(k,rr,soft))]
    first = 0 if k<45 else 1 if k<50 else 2 if k<55 else 3
    trio = []
    for j,target in enumerate((k,k+7,k+12)):
        source = min(STRINGS[first+j], key=lambda n:abs(n-target))
        trio.append((target,source,_direct_file(source,(rr+j)%4,soft)))
    return trio


def _stroke(p,k,rr,power,nrr):
    t = TONE[p]
    cab,drives,cascade,_ = t.amp
    hard = rr>=nrr//2
    takes = _strings(k,rr,power,not hard and p==29)
    # Hash the actual direct recordings, not the stem renders or the old packs.
    length = _ring_length(p) if power else t.length
    digest = hashlib.sha256(repr((p,k,rr,power,nrr,t.amp,t.bands,length)).encode())
    for _,_,path in takes:
        digest.update(path.read_bytes())
    digest.update(Path(amp.__file__).read_bytes())
    # Anchor both boundaries at line starts so the markers inside this
    # expression cannot truncate the recipe's cache key.
    recipe = Path(__file__).read_bytes().split(b'\ndef _direct_file(')[1]
    digest.update(recipe.split(b'\ndef _join(')[0])
    digest.update(repr((STRINGS,WORKING[p])).encode())
    cache = CACHE/f'stack-{digest.hexdigest()}.npy'
    if cache.exists():
        return np.load(cache)
    n = int((length+.23)*R)
    dry = np.zeros(n)
    rng = np.random.default_rng(2008+p*101+k*13+rr)
    offset = 0
    for j,(target,source,path) in enumerate(takes):
        string = L.retune(_direct(path,source),100*(source-target))
        size = min(n-offset,len(string))
        if size<n-offset:
            string = L.cut(string,0,len(string)/R+.01,fade=.11,lead=.0001)
        dry[offset:offset+size] += string[:size]*lin((0,-1.55,-2.35)[j]+rng.uniform(-.46,.46))
        offset += round(R*rng.uniform(.006,.009))
    drive = drives[int(hard)]*rng.uniform(.94,1.06)
    if power:
        drive *= .88 if p==30 else .95
    elif p==29 and 51<=k<=64:
        drive *= .69
    grip = float(p==30 and (power or k<=52))
    x = amp.stack(dry,hz(k),cab,drive,cascade,grip,power)
    x = eq(x,*t.bands,('lp',8600,6))
    x = x[onset(x):]
    x[:16] *= np.linspace(0,1,16)
    if not power:
        x = L.retune(x,L.cents_off(x,k,.06,.48,span=30))
    x *= lin(level(x,p)+WORKING[p]+ (4.65 if power else 0))
    for _ in range(2):
        x = L.limit(x,-1.65,look=.85,rel=12)
        x *= lin(min(level(x,p)+WORKING[p]+(4.65 if power else 0), -1.25-db(max(abs(x)))))
    CACHE.mkdir(exist_ok=True,parents=True)
    np.save(cache,x)
    return x


def _join(takes,at):
    """Blend alternate strokes into one real sustain, without pitch slides.

    Match polarity across the overlap. Both the attack and the delayed tail
    run at their original speed. The summed envelope is power compensated.
    """
    end = round(at*R)
    start = end-round(.205*R)
    w = np.sin(np.linspace(0,np.pi/2,end-start))**2
    levels = [rms(x[start:end]) for x in takes]
    body = takes[int(np.argsort(levels)[(len(takes)-1)//2])]
    ref = body[start:end]
    attacks = []
    for x in takes:
        z = x[:end].copy()
        if np.dot(z[start:],ref)<0:
            z *= -1
        ratio = np.clip(rms(ref)/rms(z[start:]),.73,1.4)
        z *= 1+(ratio-1)*np.clip((np.arange(end)-start+.29*R)/(.29*R),0,1)
        corr = np.clip(np.dot(z[start:],ref)/(len(ref)*rms(ref)*rms(z[start:])),0,1)
        z[start:] *= (1-w)/np.sqrt(1-2*(1-corr)*w*(1-w))
        attacks.append(z)
    tail = body.copy()
    tail[:start] = 0
    tail[start:end] *= w
    return attacks,tail


def _extension(p,k,i,lo,hi):
    # Measured low-string attack bend when stretched below open E.
    if p==29 and k==41 and i==1:
        return [(lo,hi,3)]
    if k!=40:
        return [(lo,hi,0)]
    if p==30:
        # The second stroke has the least pitch bend below the guitar's range.
        return ([(lo,25,-5),(26,39,0)] if i==1 else [])+[(40,hi,0)]
    ranges = {(29,0): [(34,-5)], (29,1): [(24,-5),(25,-2)]}
    cuts = []
    for end,c in ranges.get((p,i),[]):
        cuts.append((lo,end,c))
        lo = end+1
    return cuts+[(lo,hi,0)]


def _ring_length(p):
    return 3.96 if p==29 else 4.38


def _articulation(x,p,power):
    """Control pick overshoot separately from the energy after the stroke."""
    t = np.arange(len(x))/R
    if p==30:
        if power:
            # Back off the initial low-end surge as the three strings arrive.
            front = eq(x, ('low',185,-8), ('bell',163,3.1,2.6), ('bell',325,1.4,-2.2), ('bell',2250,1,-3.15), ('high',4500,1.9))
            gain = -3.3*np.exp(-t/.032)
            wet = .54+.46*np.exp(-t/.13)
            x = x + (eq(x, ('high',2000,-1.1), ('bell',350,1.25,-2))-x)*np.clip((t-.055)/.059,0,1)
        else:
            # A firm low string stays audible under the palm. The edge of
            # the pick gives way to the darker string within one gallop.
            front = eq(x, ('bell',410,.82,7.65), ('high',3400,6.5))
            gain = 1.75*np.exp(-t/.14)
            wet = np.exp(-t/.135)
    elif power:
        front = eq(x, ('low',330,3.8), ('bell',870,1.26,-1.9), ('high',1750,-3.7))
        gain = -7*np.exp(-t/.026)
        wet = .8+.2*np.exp(-t/.17)
    else:
        # Pick bite settles into upper harmonics as the amp recovers.
        front = eq(x, ('low',175,2.0), ('high',2100,5.8))
        gain = -2.9*np.exp(-t/.034)
        wet = 1-np.exp(-t/.086)
    return (x+(front-x)*wet)*10**(gain/20)


def _drive_contour(p,x,power):
    """Seat the pick against the loudest short window of the ringing string."""
    age = np.arange(len(x))/R
    if p==29:
        depth = 13. if power else 2.6
        x *= 10**(-depth*np.exp(-((age-.006)/.012)**2)*np.clip((age-.0025)/.001,0,1)/20)
    elif power:
        x *= 1-.28*np.exp(-age/.012)
    else:
        x *= 1-.13*np.exp(-age/.020)
    pressure = np.convolve(x[:round(.4*R)]**2,np.ones(66)/66,'valid')
    ratio = np.sqrt(pressure[:52].max()/pressure.max())
    # A small attack correction keeps quieter layers from speaking late.
    bound = np.clip(.44/max(ratio,.01),.6 if p==29 and power else 1.,2.3)
    x *= 1+(bound-1)*np.exp(-(age/.0026)**4)
    return x


def _seat_pick(x):
    """Keep the first strong pick cycle close to note-on, even when
    transposed down. Do this on the whole take, before the sustain splice."""
    a = x[:round(.4*R)]
    power = np.convolve(a*a,np.ones(60)/60,'valid')
    hit = int(np.argmax(power[:1400]>.155*power.max()))
    start = max(0,hit-24)
    if start:
        x = x[start:].copy()
        x[:17] *= np.sin(np.linspace(0,np.pi/2,17))**2
    return x


def _bloom(body,attack,k,p,length):
    """Keep the moving partials of a real amplified chord. Crossfade
    phase-compatible stretches instead of repeating a harmonic snapshot."""
    from scipy.ndimage import uniform_filter1d
    rate = RATE
    x = soxr.resample(body,R,rate,'VHQ')
    n = min(len(x)-int(.035*rate),round(length*rate))
    x = x[:n].copy()
    sec = np.arange(n)/rate
    # Recover compression as the strings become quiet, without gain riding
    # individual cycles of the slow beat. Never boost a silent release.
    power = uniform_filter1d(x*x,int(.31*rate))
    power = uniform_filter1d(power,int(.21*rate))
    ref = rms(attack[round(.08*R):round(.30*R)])
    # Level the loop. Overdrive continues losing energy from the loop
    # start, while the more compressed stack blooms through the first pass.
    a = round(1.92*rate)
    target = ref * 10**(-(3.86 if p==29 else -.10)*np.minimum(sec,a/rate)/20)
    gain = np.clip(target/np.sqrt(np.maximum(power,1e-10)),.47,13.)
    x *= 1+(gain-1)*np.clip((sec-1.11)/.69,0,1)
    w = round(.23*rate)
    ref = x[a-w:a]
    # The root and fifth are both close to multiples of half the root.
    period = rate*2/hz(k)
    ends = [a+round(j*period) for j in range(int((n-a-.30*rate)/period),int((n-a-300)/period))]
    def match(b):
        other = x[b-w:b]
        return np.dot(ref,other)/(w*rms(ref)*rms(other))
    end = max(ends,key=match)
    corr = np.clip(match(end),0,1)
    fade = np.sin(np.linspace(0,np.pi/2,w))**2
    x[end-w:end] = ((1-fade)*x[end-w:end]+fade*ref)/np.sqrt(1-2*(1-corr)*fade*(1-fade))
    x[end:] = x[a:a+n-end]
    # The rapid string decay follows the *sounding* pitch, not the +48
    # trigger. Leave key_decay at zero to keep the mapped chord ringing.
    envelope = dict(hold=(a if p==29 else end)/rate,
                    decay=100/(3.50 if p==29 else 2.6), sustain_db=-100)
    return x[:end+280],(a,end),envelope


def _driven(p):
    t = TONE[p]
    zones = []
    attacks = Reel(f'pick{p}',quality=4,rate=RATE,channels=1,gap=.04)
    space = Reel(f'air{p}',quality=2,rate=RATE,channels=2,gap=.035)
    hands = Reel("grip",quality=4,rate=RATE,channels=1,gap=.035)
    grips = []
    hits = []
    singles = [(lo,min(hi,87),k,False) for lo,hi,k in ranges(p)]
    chords = [(k+47,k+49,k,True) for k in POWER_ROOTS]
    for lo,hi,k,power in singles+chords:
        root = k+48 if power else k
        count = 4 if power or (p==30 and k<=64) else 2
        sounds = [_stroke(p,k,i,power,count) for i in range(count)]
        if power:
            # The combined spectrum has a virtual fundamental one octave down.
            sounds = [L.retune(x,L.cents_off(x,k-12,.06,.48,span=24)) for x in sounds]
        upper = p==30 and not power and k>52
        if not upper:
            sounds = [_seat_pick(_articulation(x,p,power)) for x in sounds]
        if power:
            # Amp compression fills the decay before the shared string
            # enters. Fade to the slow level follower without a second swell.
            for x in sounds:
                age = np.arange(len(x))/R
                ride = np.clip((age-.18)/.84,0,1)
                x *= 10**((1.89 if p==29 else 5.94)*ride/20)
        picks,body = _join(sounds,1.10 if power else .86)
        release = (.579 if power else .32) if p==30 else (.22 if power else .274)
        args = dict(key=(lo,hi),release=release,vel_att_cb=665 if p==30 else 865,
                    reverb=0 if p==29 else .016,attack=.00065,
                    vel_to_cutoff_cents=-1500,cutoff_hz=13500)
        offset = (POWER_GAIN[p]-4.65 if power else 0)-WORKING[p]
        offset += (-3.65 if power else 6.35) if p==30 else (-2.2 if power else .2)
        if upper:
            # Unmuted single notes outside the low-string passage keep
            # the original drive response, release and velocity law.
            args.update(release=t.release,vel_att_cb=None,reverb=t.send)
            offset = -WORKING[p]-1.1
        if power:
            data,loop,env = _bloom(body,picks[0],k,p,_ring_length(p))
        else:
            data,loop,env = sustain(body,k,t.length)
        data = L.limit(data,-1.45-t.gain-offset,look=.8,rel=9,rate=RATE)
        tail = Sample(f'tail{p}_{root}',data,RATE,root,loop=loop,quality=3.2)
        zones.append(Zone(tail,gain_db=offset,**env,**args))
        # Power strokes have separate low and high drive pairs. Normal
        # gallops rotate all four recordings across the live velocity band.
        if power:
            split = t.splits[0]
            bins = [(i%2+2*(v[0]>=split),v) for a,b in ((0,split-1),(split,127))
                    for i,v in _deal(a,b,2)]
        elif count==4:
            bins = _alternates(4)
        else:
            bins = dynamics(p)
        for i,x in enumerate(picks):
            vs = [v for index,v in bins if i==index]
            if power and p==30:
                # Keep the palm stroke at the same perceived level as a
                # separately struck triad, then open into the common sustain.
                attack = np.clip((.094-np.arange(len(x))/R)/.04,0,1)
                meter = loud(x[:round(.067*R)],.067)
                trim = np.clip(.6+.78*(-9.17-meter),-.9,1.5)
                x = x*(1+(lin(trim)-1)*attack)
            elif not power and p==30 and k<=52:
                x = x*(1-.062*np.clip((.083-np.arange(len(x))/R)/.026,0,1))
            if not upper:
                x = _drive_contour(p,x,power)
            x = L.limit(x,(1.35 if power else -1.8)-t.gain-offset,look=.68,rel=7)
            if p==30 and not power and k<=52:
                # The short pick/bridge response rings through note-off.
                # Its complement obeys note-off, so held notes stay seamless.
                n = round(.138*R)
                age = np.arange(n)/R
                w = .5+.5*np.cos(np.pi*np.clip((age-.078)/.024,0,1))
                # The hand stops the upper harmonics first. The bass
                # component of the same string keeps driving the cabinet.
                low = signal.sosfiltfilt(signal.butter(3,215,fs=R,output='sos'),x)[:n]
                ring = np.exp(-((age-.091)/.034)**2)*np.clip((.138-age)/.019,0,1)
                grip = x[:n]*w + low*ring*.375
                grips.append((hands.add(grip),root,offset,vs,args,i))
                x[:n] *= 1-w
            h = attacks.add(x)
            room_time = .176 if p==30 else .22
            clip = picks[i][:round(room_time*R)]
            diff = amp.room(clip,i*2+1)-amp.room(clip,i*2+2)
            diff *= lin(t.amp[3])*rms(clip)/rms(diff)
            diff = L.cut(diff,0,room_time,fade=.096,lead=.0001)
            side = space.add(np.column_stack([diff,-diff]))
            cuts = _extension(p,k,i,lo,hi) if not power else [(lo,hi,0)]
            for a,b,tuning in cuts:
                stripes = [(0,127)] if p==30 and b<40 else vs
                hits.append((h,side,root,offset,stripes,dict(args,key=(a,b)),tuning,power))
    for h,side,root,offset,vs,args,tuning,power in hits:
        for v in vs:
            kw = dict(vel=v,tune_cents=(60-root)*100+tuning,scale_tuning=100,one_shot=False,**args)
            if power:
                # Two channels at constant power give a strum 3 dB of
                # additional peak headroom without duplicating sample bytes.
                for pan in (-1,1):
                    zones.extend(attacks.zones(h,gain_db=offset-3.01,pan=pan,**kw))
            else:
                zones.extend(attacks.zones(h,gain_db=offset,**kw))
            zones.extend(space.zones(side,gain_db=offset-3.01,**kw))
    for h,root,offset,vs,args,i in grips:
        for a,b,tuning in _extension(p,root,i,*args['key']):
            for v in ([(0,127)] if b<40 else vs):
                kw = dict(args,key=(a,b),vel=v,tune_cents=(60-root)*100+tuning,scale_tuning=100)
                zones.extend(hands.zones(h,gain_db=offset,**kw))
    return Patch(0,p,t.name,zones,quality=t.quality,gain_db=t.gain+(1.1 if p==30 else 0))


def _deal(lo,hi,count):
    block = 6*count
    return [(i,v) for a in range(lo,hi+1,block)
            for i,v in L.stripes(a,min(hi,a+block-1),count,3)]


def _build(p):
    t = TONE[p]
    if p in (29,30):
        return _driven(p)
    if p==105:
        return _banjo()
    bins = dynamics(p)
    zones = []
    hits = []
    side = p in (24,25)
    rate = 32000 if p==26 else RATE
    reel = Reel(f'g{p}',quality=t.quality,rate=rate,channels=2 if side else 1,gap=.035)
    for lo,hi,k in ranges(p):
        for layer in sorted(set(i for i,_ in bins)):
            x = _body(p,balance(p,voice(p,k,layer)),k)
            m = L.mono(x)
            gain = level(m,p)
            # SF3 attenuation cannot amplify above full scale. Tame just the
            # highest pick peaks instead of reducing every note in the patch.
            cap = {26:-4.4,28:-5.3}.get(p,-1.1)
            if p == 28:
                # Let the choke breathe after the initial snap.
                m = m * (1 + .66*np.clip((np.arange(len(m))/R-.014)/.058,0,1))
                gain = level(m,p)
            # Keep master trims independent of the working compressor threshold.
            reference = {26:5.78,28:3.11}.get(p,t.gain)
            if db(np.max(abs(m)))+gain+reference > cap:
                for _ in range(3):
                    m = L.limit(m,cap-reference-gain,look=.55,rel=2. if p==28 else 3.2)
                    gain = min(level(m,p),-.65-reference-db(np.max(abs(m))))
            if p == 26:
                # Leave space for the bass under close-position voicings.
                gain -= np.clip((60-k)*.205+.15,0,4.25) if k<=54 else 0
                if layer < 2:
                    gain += .24
            if p == 28:
                m = eq(m, ('hp',56))
                # Vary string arrival by a fraction of a millisecond.
                delay = (k*7+layer*3)%13
                m = np.pad(m,(delay,0))
                gain = min(gain + .28*np.clip((60-k)/8,0,1),-1.4-reference-db(np.max(abs(m))))
            args = dict(release=t.release,attack=.00065,reverb=t.send,
                        vel_to_cutoff_cents=-1600,cutoff_hz=15000)
            vel = [v for i,v in bins if i==layer]
            splits = list(tuned_ranges(p,k,layer,lo,hi,vel))
            if p==28:
                h = reel.add(L.cut(m,0,t.length,lead=.0001))
                hits.append((h,k,gain,splits,args))
                continue
            data,loop,env = sustain(m,k,t.length,rate)
            s = Sample(f'g{p}_{k}_{layer}',data,rate,k,loop=loop)
            for keys,adjust,vs in splits:
                for v in vs:
                    zones.append(Zone(s,key=keys,vel=v,gain_db=gain,tune_cents=adjust,**env,**args))
            if side:
                # Retain the recorded difference and add a diffuse stereo early field.
                n = int(.335*R)
                diff = eq((x[:n,0]-x[:n,1])*.5, ('hp',220))
                diff *= min(1.45,.22*rms(m[:n])/rms(diff))
                diff += .115*(amp.room(m[:n],1)-amp.room(m[:n],2))
                diff = L.cut(diff,0,n/R,fade=.19,lead=.0001)
                h = reel.add(np.stack([diff,-diff],axis=1))
                hits.append((h,k,gain-3.01,splits,args))
    for h,k,gain,splits,args in hits:
        for keys,adjust,vs in splits:
            for v in vs:
                zones.extend(reel.zones(h,key=keys,vel=v,gain_db=gain,tune_cents=(60-k)*100+adjust,
                                        scale_tuning=100,one_shot=False,**args))
    return Patch(0,p,t.name,zones,quality=t.quality,gain_db=t.gain)


def build_024(): return _build(24)
def build_025(): return _build(25)
def build_026(): return _build(26)
def build_027(): return _build(27)
def build_028(): return _build(28)
def build_029(): return _build(29)
def build_030(): return _build(30)
def build_105(): return _build(105)


PACKS = {
    f'0:{p}': dict(build=globals()[f'build_{p:03d}'],name=t.name,method=t.method,
                   sources=list(t.sources),budget_kb=t.budget)
    for p,t in TONE.items()
}


def main(keys):
    OUT.mkdir(exist_ok=True,parents=True)
    sf3.CACHE_DIR = CACHE/'ogg'
    for key in keys or PACKS:
        start = time.perf_counter()
        spec = PACKS[key]
        patch = spec['build']()
        path = OUT/f'000-{patch.program:03d}.sf3'
        info = L.write_sf3(patch,path)
        errs = L.validate_sf3(path)
        if errs:
            raise ValueError((key,errs[:3]))
        print(f"{path.name} valid, {len(patch.zones)} zones, {info['bytes']/1024:.1f} / "
              f"{spec['budget_kb']} KB, {time.perf_counter()-start:.2f}s", flush=True)


if __name__ == '__main__':
    main(sys.argv[1:])
