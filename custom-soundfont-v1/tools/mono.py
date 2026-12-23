"""What is lost when left and right meet in one phone speaker, per instrument, on the notes the styles play.

    python tools/mono.py [all | 25,48] [.work/next]     # needs .work/stems (node tools/stems.mjs)

(L+R)/2 against the stereo energy, in dB: 0 = nothing lost, -3 = two unrelated takes, below -6 = they cancel.
First the fundamental, then the whole note (K-weighted). On 2026-12-23 it found a steel-string D4 that lost 19 dB.
"""
import sys,json,glob; sys.path.insert(0,'.')
from collections import Counter
from recorded.lib import *
from recorded.play import render_many,notes
from recorded.lib import _kw
folder=sys.argv[2] if len(sys.argv)>2 else 'packs'
used={}
for f in glob.glob('.work/stems/*.json'):
    s=json.load(open(f))
    for c,v in s['channels'].items():
        if c!='9': used.setdefault(v['program'],Counter()).update(e['pitch'] for e in v['events'])
progs=[int(x) for x in sys.argv[1].split(',')] if len(sys.argv)>1 and sys.argv[1]!='all' else sorted(used)
def kw(x):
    for b,a in _kw(R): x=signal.lfilter(b,a,x,axis=0)
    return x
import os
for p in progs:
    d=folder if os.path.exists(f'{folder}/000-{p:03d}.sf3') else 'packs'
    ks=[k for k,n in sorted(used.get(p,Counter({k:1 for k in range(50,80)})).items())]; jobs=[(f'{d}/000-{p:03d}.sf3',f'0:{p}',notes([(k,i*1.0,.6,v) for i,k in enumerate(ks)],reverb=[0,0,0,0])) for v in (75,100)]
    rows=[]
    for v,x in zip((75,100),render_many(jobs)):
        for i,k in enumerate(ks):
            s=x[int(i*R):int((i+.6)*R)]; f=hz(k); w=np.hanning(len(s))[:,None]; X=np.fft.rfft(s*w,1<<16,axis=0); fr=np.fft.rfftfreq(1<<16,1/R); b=(fr>=.8*f)&(fr<1.3*f)
            loss=lambda S: 10*np.log10((np.abs(S.sum(1)/2)**2).sum()/((np.abs(S)**2).sum()/2)+1e-9)
            y=kw(s); rows.append((loss(X[b]),10*np.log10(((y.sum(1)/2)**2).sum()/((y**2).sum()/2)+1e-9),k,v,used.get(p,{}).get(k,0)))
    fu=np.array([r[0] for r in rows]); wh=np.array([r[1] for r in rows]); n=np.array([r[4] for r in rows],float); n=n/n.sum() if n.sum() else np.ones(len(n))/len(n)
    bad=sorted(rows)[:4]
    print('%4d  fundamental: mean %5.1f, worst %6.1f, below -6 dB in %3.0f%% of the played notes | whole note: mean %5.1f, worst %5.1f | worst keys %s'%(p,(fu*n).sum(),fu.min(),100*n[fu<-6].sum(),(wh*n).sum(),wh.min(),' '.join('%d(%.0f)'%(r[2],r[0]) for r in bad)))
