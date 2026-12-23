"""The body of an instrument, key by key: fundamental, second harmonic and 1.5-4 kHz against the loudness of the note.

    python tools/body.py 28 [velocity] [pack.sf3]       # next to the edition the owner rated on 2026-12-22

A tone curve that suits the low strings can hollow out the high notes; average spectra do not show it, this table does.
"""
import sys; sys.path.insert(0,'.')
from recorded.lib import *
from recorded.play import render_many,notes
from recorded.calibrate import integrated
p=int(sys.argv[1]); vel=int(sys.argv[2]) if len(sys.argv)>2 else 95; new=sys.argv[3] if len(sys.argv)>3 else f'packs/000-{p:03d}.sf3'
ks=list(range(40,80,2)); D=.5
def show(f):
    x=render_many([(f,f'0:{p}',notes([(k,i*1.2,D,vel) for i,k in enumerate(ks)],reverb=[0,0,0,0]))])[0].mean(1); out=[]
    for i,k in enumerate(ks):
        s=x[int(i*1.2*R):int((i*1.2+.6)*R)]; a=int(np.argmax(np.abs(s)>.1*np.abs(s).max())); s=s[a:a+int(.35*R)]; L=loud(s,.2)
        X=np.abs(np.fft.rfft(s,1<<16))**2/(1<<15)/len(s); f=np.fft.rfftfreq(1<<16,1/R); h=440*2**((k-69)/12)
        b=lambda lo,hi: 10*np.log10(X[(f>=lo)&(f<hi)].sum()+1e-14)-L
        out.append((b(.7*h,1.45*h),b(1.45*h,2.5*h),b(1500,4000)))
    return np.array(out)
a=show(new); b=show(f'.work/edition-2026-12-22/packs/000-{p:03d}.sf3')
print('program',p,'velocity',vel); print('key    fundamental        2nd harmonic       1.5-4 kHz      (new, rated, difference)')
for i,k in enumerate(ks): print('%3d '%k,'   '.join('%6.1f %6.1f %+5.1f'%(a[i,j],b[i,j],a[i,j]-b[i,j]) for j in range(3)))
