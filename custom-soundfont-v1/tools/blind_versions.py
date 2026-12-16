"""Blind comparison of pack versions (.work/v1packs, v2packs, v3packs) and REF by audio models through the agy CLI.
Needs tools/blind_test.py to have been run (phrases) and env S = a folder for clips and logs/."""
import json,subprocess,random,os,re,sys,collections
S=os.environ['S']; J={'0:0':5,'0:25':1,'0:24':8,'0:52':0}; F={'0:0':'000-000','0:25':'000-025','0:24':'000-024','0:52':'000-052'}; N={'0:0':'PIANO','0:25':'STEEL','0:24':'NYLON','0:52':'CHOIR'}
it=[]
for p,j in J.items():
    for v in('v1','v2','v3','ref'):
        o=f'.work/b4_{p.replace(":","_")}_{v}.wav'
        c=['node','tools/render.mjs','--preset',p,'--job',f'.work/blind/{j}.json','--out',o]+(['--lib','ref'] if v=='ref' else ['--sf3',f'.work/{v}packs/{F[p]}.sf3']); subprocess.run(c,capture_output=True); it.append((p,v,o))
Q="Open clip00.mp3 … clip15.mp3 in this directory one by one with your file viewing tool and LISTEN (no code analysis). Each contains one instrument playing the same kind of phrase; several clips may be the same kind of instrument. For each, one line: clip number | instrument you hear, as specific as possible | realism 1-10 | shortest remark on what sounds artificial."
res=collections.defaultdict(list)
for seed in(11,12):
    o=it[:]; random.Random(seed).shuffle(o); d=f'{S}/blind4_{seed}'; os.makedirs(d,exist_ok=True)
    for i,(p,v,w) in enumerate(o): subprocess.run(['ffmpeg','-loglevel','error','-y','-i',w,'-ac','1','-b:a','64k',f'{d}/clip{i:02d}.mp3'],check=True)
    for m in('neon','carbon'):
        t=subprocess.run([os.path.expandvars(r'%LOCALAPPDATA%/agy/bin/agy.exe'),'-p',Q,'--model',f'gemini-4-{m}-low','--mode','auto','--sandbox'],cwd=d,capture_output=True,text=True,encoding='utf8',stdin=subprocess.DEVNULL).stdout
        open(f'{S}/logs/b4_{seed}_{m}.log','w',encoding='utf8').write(t); c=0
        for l in t.splitlines():
            q=re.match(r'\W*(?:clip)?[\s_-]*(\d+)',l,re.I); a=[x.strip(' *') for x in l.strip('| ').split('|')]
            if q and len(a)>=4 and int(q[1])<16:
                r=re.search(r'\d+(\.\d)?',a[2]); p,v,_=o[int(q[1])]; res[N[p],v].append((float(r[0]),a[1][:45],a[3][:70])); c+=1
        print(seed,m,c,'lines')
for k in sorted(res): print(k,'mean',round(sum(x[0] for x in res[k])/len(res[k]),1),[f'{x[0]:.0f} {x[1]}' for x in res[k]])
