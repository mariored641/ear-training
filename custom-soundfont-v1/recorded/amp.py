"""Offline mono guitar chain. All impulse responses are generated here."""
from functools import lru_cache
import math

import numba as nb
import numpy as np
import soxr
from scipy import signal

from recorded.lib import R, eq, lin, rms


@nb.njit(cache=True)
def _valves(x, rate, drive, cascade, sag):
    """AC-coupled biased triodes, then a sagging push-pull output pair."""
    y = np.empty_like(x)
    bias = charge = current = blocked = pole = 0.
    grid = 1 - math.exp(-2 * math.pi * 74 / rate)
    miller = 1 - math.exp(-2 * math.pi * 6300 / rate)
    recover = 1 - math.exp(-1 / (.066 * rate))
    draw = 1 - math.exp(-1 / (.008 * rate))
    for i in range(len(x)):
        b = .19 - .24 * bias
        u = math.tanh(x[i] * drive + b) - math.tanh(b)
        bias += recover * (u*u - bias)
        # Coupling capacitor and interstage treble loss.
        blocked += grid * (u - blocked)
        pole += miller * (u - .82 * blocked - pole)
        v = math.tanh(cascade * pole - .11) + .1095584702
        current += (draw if v*v > current else recover) * (v*v - current)
        charge += recover * (current - charge)
        y[i] = math.tanh(1.32 * v / (1 + sag * (current + charge)))
    return y


# Cabinet resonance (Hz, gain), cone break-up modes, upper rolloff, ribbon blend.
_CABS = {
    'combo': (114, 2, [(420, 1, -1.6), (1260, 1.6, 1.2), (2400, 1, 2)], 4800, .38),
    'open': (103, 3, [(480, 1, -2), (1720, 1.7, 2), (2650, 1.9, 4), (4110, 2, 2)], 6150, .18),
    'brit': (92, 5, [(350, 1, -2), (880, 1.4, 2), (1420, 1.55, 5), (2620, 2, 3.8),
                      (3650, 2, 3.8), (4650, 2.4, 4)], 7000, .21),
    'closed': (99, 5, [(380, 1.2, -3), (920, 1.4, 2), (1560, 1.8, 3.6),
                        (2580, 2, 5.0), (3520, 2.2, 5)], 6500, .15),
}


@lru_cache(None)
def _cabinet(kind):
    res, boost, modes, cliff, blend = _CABS[kind]
    h = np.zeros(int(.07 * R))
    h[0] = 1
    h = eq(h, ('hp', 49), ('bell', res, 1.45, boost),
           *(('bell', *mode) for mode in modes),
           *(('bell', f, 5.5, -2.4) for f in (585, 1210, 2060, 3140)),
           ('lp', cliff, 4), ('lp', cliff * 1.22))
    # On-axis moving coil plus a slightly farther off-axis ribbon.
    close = eq(h, ('bell', 3600, 1.6, 1.5))
    ribbon = eq(h, ('low', 185, 2), ('high', 2700, -4))
    close *= 1 - blend
    close[4:] += blend * ribbon[:-4]
    return close


@lru_cache(None)
def _reflections(seed):
    rng = np.random.default_rng(4070 + seed)
    t = np.arange(int(.128 * R)) / R
    h = np.zeros_like(t)
    for ms, g in ((4.6, .73), (7.9, -.55), (11.8, .46), (16.1, .33), (21.6, -.26)):
        h[round((ms + rng.uniform(-.5, .5)) * R / 1000)] = g
    h += rng.standard_normal(len(t)) * .022 * np.exp(-30 * t) * (t > .016)
    h = eq(h, ('hp', 180), ('lp', 4100))
    return h / np.linalg.norm(h)


def room(x, seed=0):
    return signal.fftconvolve(x, _reflections(seed))[:len(x)]


def amplify(x, cab, drive, cascade, air, pre=()):
    x = eq(x, ('hp', 53), *pre)
    x = x * (.22 / rms(x[int(.018*R):int(.14*R)]))
    os = 8 if cascade > 1.6 else 4
    y = soxr.resample(x, R, R * os, 'VHQ')
    y = _valves(y, R * os, drive, cascade, .38 if os == 8 else .16)
    y = soxr.resample(y, R * os, R, 'VHQ')[:len(x)]
    y = signal.fftconvolve(y, _cabinet(cab))[:len(y)]
    return y + lin(air) * room(y)


def stack(x, root, cab, drive, cascade, damping, power=False):
    """One dynamic tube circuit for all strings of a downstroke.

    Bias and power sag follow the summed bridge signal. Grip damps the
    high strings before clipping, then releases into the speaker response.
    """
    heavy = cab == 'closed'
    t = np.arange(len(x))/R
    palm = damping * (.5+.5*np.cos(np.pi*np.clip((t-.040)/.051,0,1)))
    x = eq(x, ('hp',52), ('hp',112 if heavy else 86,1), ('lp',6800),
           ('bell',960,.83,1.7))
    x *= .22/rms(x[int(.02*R):int(.135*R)])
    # No per-block normalisation. As the strings lose energy the input
    # moves away from the clipping knee and the upper harmonics retreat.
    # A palm on the bridge shortens the string, it does not remove the pick: keep the bite on the high-gain sound.
    y = x + palm*(eq(x, ('high', 900, -3.0) if heavy else ('high', 520, -6.5))-x)
    y *= .49+.51*np.exp(-t/1.14)
    up = soxr.resample(y,R,R*8,'VHQ')
    z = _valves(up,R*8,drive,cascade,.32)
    z = soxr.resample(z,R*8,R,'VHQ')[:len(x)]
    z = signal.fftconvolve(z,_cabinet(cab))[:len(z)]
    if damping:
        body = eq(x, ('hp',68), ('lp',max(173,root*1.16),4))
        body *= rms(z[:2646])/rms(body[:2646])
        if heavy:
            pick = eq(x, ('hp', 1700), ('lp', 6500)) * np.exp(-t/.0055)
            pick *= .55*rms(z[:2646])/(rms(pick[:480])+1e-12)
            z += palm*(eq(z, ('bell', 260, .9, -2.5), ('high', 1500, 1.5)) + .85*body - z) + pick
        else:
            z += palm*(.8*eq(z, ('high',680,-5.4)) + .7*body - z)
    # Off-axis response and steep paper cone loss. Retain the pick band.
    z = eq(z, ('bell',2570,1.6,1.3), ('bell',3680,1.87,-2.0 if heavy else -1.5),
           ('lp',7800 if heavy else 7600,4))
    dark = eq(z, ('high',1750,(-2.4 if heavy else -3.0) if power else -2.8))
    z += (1-np.exp(-t/.56))*(dark-z)
    return z*(.48+.52*np.exp(-t/1.72))

