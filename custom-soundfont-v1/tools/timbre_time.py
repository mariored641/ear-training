"""How brightness evolves over time, OURS minus REF: the measurement that explains "wrong instrument" impressions.
python tools/timbre_time.py 0:25:50,60,69 [0:24:50,60,69 …] [--vel 92]
Rows = time windows, columns = frequency bands, dB relative to each sound's own loudest cell."""
import json,subprocess,sys,os,numpy as np,soundfile as sf
os.makedirs('.work/tt',exist_ok=True)
VEL=int(sys.argv[sys.argv.index('--vel')+1]) if '--vel' in sys.argv else 92
T=[(':'.join(a.split(':')[:2]),[int(k) for k in a.split(':')[2].split(',')]) for a in sys.argv[1:] if a.count(':')==2]
jobs=[]
for p,ks in T:
    for k in ks:
        for lib in('ours','ref'):
            n=f".work/tt/{p.replace(':','_')}_{k}"; json.dump(dict(tail=.3,dry=True,events=[dict(on=.05,off=2.4,pitch=k,vel=VEL)]),open(n+'.json','w'))
            jobs.append(dict(lib=lib,preset=p,job=n+'.json',out=f'{n}_{lib}.wav',raw=True))
json.dump(jobs,open(f'.work/tt/batch_{os.getpid()}.json','w')); subprocess.run(['node','tools/render.mjs','--batch',f'.work/tt/batch_{os.getpid()}.json'],capture_output=True)
B=[(0,250),(250,500),(500,1000),(1000,2000),(2000,4000),(4000,9000)]; W=[(0,.02),(.02,.08),(.08,.25),(.25,.7),(.7,1.5),(1.5,2.3)]
def an(f):
    x,sr=sf.read(f); m=x.mean(1) if x.ndim>1 else x
    s=np.argmax(np.abs(m)>np.abs(m).max()*.02); m=m[s:]; out=[]
    for a,b in W:
        y=m[int(a*sr):int(b*sr)]; X=np.abs(np.fft.rfft(y*np.hanning(len(y)),max(len(y),8192)))**2/ (len(y)); fr=np.fft.rfftfreq(max(len(y),8192),1/sr)
        out.append([10*np.log10(X[(fr>=l)&(fr<h)].sum()/max(len(y),8192)+1e-14) for l,h in B])
    return np.array(out)
for p,ks in T:
    D=[]
    for k in ks:
        n=f".work/tt/{p.replace(':','_')}_{k}"; o,r=an(n+'_ours.wav'),an(n+'_ref.wav'); D.append((o-o.max())-(r-r.max()))
    print(p,'OURS minus REF, dB (rows: time window ms; cols 0-250 250-500 500-1k 1-2k 2-4k 4-9k), mean of keys',ks)
    for (a,b),row in zip(W,np.mean(D,0)): print(f'  {int(a*1000):5d}-{int(b*1000):<5d}',' '.join(f'{v:+6.1f}' for v in row))
