import json,sys,re,collections
a,b=(json.load(open(x,encoding='utf-8')) for x in sys.argv[1:3]); d=0;ex=[];cnt=[]
for r in a:
    A,B=collections.Counter(a[r]),collections.Counter(b.get(r,[]))
    m=(A-B)+(B-A)
    if m: d+=sum(m.values()); cnt.append((r,sum(m.values()))); ex+=[(r,k[:330]) for k in list(m)[:2]]
print('differing nodes',d,cnt[:12]); [print(e) for e in ex[:6]]
