"""Blind listening test clips: the same phrase per instrument, OURS (X) and REF (Y), shuffled, no names.
python tools/blind_test.py -> .work/blindX, .work/blindY and .work/blind/key.json (the answer key).
Give a folder to a listener (person or audio model) and ask which instrument each clip is."""
import json,subprocess,random,os
ps=['0:0','0:4','0:24','0:25','0:26','0:29','0:32','0:48','0:52','128:0']
random.seed(7); order=ps[:]; random.shuffle(order)
def ev(p):
    e=[]; t=0
    if p=='128:0':
        for b in range(8):
            e.append(dict(on=b*.5,off=b*.5+.1,pitch=36 if b%2==0 else 38,vel=100))
            for h in(0,.25): e.append(dict(on=b*.5+h,off=b*.5+h+.1,pitch=42,vel=85))
        e.append(dict(on=4,off=6,pitch=49,vel=100)); return e
    o=-24 if p=='0:32' else 0
    for i,n in enumerate([60,64,67,71,72,67,64,60]): e.append(dict(on=i*.4,off=i*.4+.38,pitch=n+o,vel=80+(i%3)*10))
    if p!='0:32':
        for n in(57,60,64,67): e.append(dict(on=3.4,off=5.6,pitch=n,vel=85))
    return e
os.makedirs('.work/blind',exist_ok=True); b=[]
for lib in('ours','ref'):
    for i,p in enumerate(order):
        j=f'.work/blind/{i}.json'; json.dump(dict(tail=1,events=ev(p)),open(j,'w')); b.append(dict(lib=lib,preset=p,job=j,out=f'.work/blind/{lib}_{i}.wav'))
json.dump(b,open('.work/blind/b.json','w')); subprocess.run(['node','tools/render.mjs','--batch','.work/blind/b.json'],capture_output=True)
import shutil
for lib,tag in(('ours','X'),('ref','Y')):
    d=f'.work/blind{tag}'; os.makedirs(d,exist_ok=True)
    for i in range(10): subprocess.run(['ffmpeg','-loglevel','error','-y','-i',f'.work/blind/{lib}_{i}.wav','-ac','1','-b:a','64k',f'{d}/clip{i}.mp3'])
json.dump(order,open('.work/blind/key.json','w')); print('answer key: .work/blind/key.json')
