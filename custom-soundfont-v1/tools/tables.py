"""Write the instrument and source tables of README.md and docs/sound-sources/README.md from the manifest and sources.json."""
import json, re
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
packs = json.loads((ROOT / 'packs/manifest.json').read_text(encoding='utf8'))['packs']
src = {s['id']: s for s in json.loads((ROOT / 'recorded/sources.json').read_text(encoding='utf8'))['sources']}


def put(path, tag, text):
    p = ROOT / path
    t = p.read_text(encoding='utf8')
    p.write_text(re.sub(f'(<!-- {tag} -->\n).*?(<!-- /{tag} -->)', lambda m: m[1] + text + '\n' + m[2], t, flags=re.S), encoding='utf8', newline='\n')


rows = ['| Preset | Name | KB | Made from | |', '|---|---|---|---|---|']
rows += [f"| {k} | {p['name']} | {p['bytes'] / 1024:.0f} | {p['made']}{': ' + ', '.join(p['sources']) if p['sources'] else ''} | {p['method']} |" for k, p in packs.items()]
put('README.md', 'packs', '\n'.join(rows) + f"\n\n{len(packs)} instruments, {sum(p['bytes'] for p in packs.values()) / 1048576:.1f} MB together.")

used = {}
for k, p in packs.items():
    for s in p['sources']:
        used.setdefault(s, []).append(p['name'])
link = lambda s: s.get('page') or f"https://github.com/{s['repo']}/tree/{s['sha']}"
rows = ['| מקור | מה הוקלט | כלים | רישיון |', '|---|---|---|---|']
rows += [f"| [{i}]({link(src[i])}) | {src[i]['what']} | {', '.join(used[i])} | {src[i]['licence']} |" for i in src if i in used]
put('docs/sound-sources/README.md', 'sources', '\n'.join(rows))
rest = [f"[{i}]({link(s)})" for i, s in src.items() if i not in used]
put('docs/sound-sources/README.md', 'spare', ', '.join(rest))
print(len(packs), 'packs,', len(used), 'sources in use,', len(rest), 'spare')
