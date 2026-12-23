"""Download the public-domain (CC0) recordings the packs are built from.

    python recorded/fetch.py                 # everything in sources.json
    python recorded/fetch.py --only jazzkit  # one or more source ids
    python recorded/fetch.py --check         # licence + file count only, no download

Rules for sources.json (owner's rule, 2026-12-23): the library must be 100 % ours with no obligation
to anybody. Only CC0 / public-domain recordings, the owner's own recordings, or our own synthesis.
No CC-BY (credit is an obligation), no GPL, no "free for music" licences. fetch.py refuses a
repository whose LICENSE file is not the CC0 legal text, so a mistake cannot slip in.

Every source is pinned to a commit. Files land in .cache/sources/<id>/ (git-ignored).
"""
import argparse, concurrent.futures as cf, hashlib, json, re, sys, time, urllib.parse, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / '.cache' / 'sources'
SOURCES = json.loads((Path(__file__).parent / 'sources.json').read_text(encoding='utf8'))
UA = {'User-Agent': 'sample-fetch/1.0'}


def get(url, tries=5):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return r.read()
        except Exception as e:                      # network hiccup or rate limit: back off and retry
            if getattr(e, 'code', None) == 404 or i == tries - 1:
                raise
            time.sleep(1.5 * 2 ** i)


def raw(repo, sha, path):
    return f'https://raw.githubusercontent.com/{repo}/{sha}/{urllib.parse.quote(path)}'


def check_licence(src):
    if 'page' in src:                       # a single sound: its page must carry the CC0 deed
        page = get(src['page']).decode('utf8', 'replace')
        if 'creativecommons.org/publicdomain/zero/1.0' not in page:
            raise SystemExit(f"REFUSED {src['id']}: {src['page']} is not CC0")
        return hashlib.sha256(src['page'].encode()).hexdigest()
    if 'licence_header' in src:             # a bank where each instrument states its own licence in its header
        text = get(raw(src['repo'], src['sha'], src['licence_header'])).decode('utf8', 'replace')
        if not re.search(r'^// License: Creative Commons CC0\s*$', text, re.M):
            raise SystemExit(f"REFUSED {src['id']}: header does not say CC0")
        return hashlib.sha256(text.encode()).hexdigest()
    for name in src.get('licence_files', ['LICENSE', 'license', 'LICENSE.txt', 'LICENSE.md']):
        try:
            text = get(raw(src['repo'], src['sha'], name)).decode('utf8', 'replace')
        except Exception:
            continue
        flat = re.sub(r'\s+', ' ', text)
        if 'CC0 1.0 Universal' in flat and 'Attribution' not in flat.split('Statement of Purpose')[0]:
            return hashlib.sha256(text.encode()).hexdigest()
    raise SystemExit(f"REFUSED {src['id']}: no CC0 legal text in {src['repo']}@{src['sha'][:8]}")


def fetch_zip(src):
    """A release bundle: one zip, verified against its published SHA-256, unpacked into its own folder."""
    import zipfile
    dest = CACHE / src['id']
    done = dest / '.complete'
    if done.exists() and done.read_text() == src['sha256']:
        return f"{src['id']}: already here"
    dest.mkdir(parents=True, exist_ok=True)
    tmp = CACHE / f"{src['id']}.zip.part"
    h = hashlib.sha256()
    with urllib.request.urlopen(urllib.request.Request(src['zip'], headers=UA), timeout=120) as r, open(tmp, 'wb') as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
            h.update(chunk)
    if h.hexdigest() != src['sha256']:
        raise SystemExit(f"{src['id']}: checksum mismatch")
    with zipfile.ZipFile(tmp) as z:
        for m in z.infolist():
            name = Path(m.filename)
            if m.is_dir() or name.is_absolute() or '..' in name.parts:
                continue
            out = dest / name.name                          # flat: the bundles hold one folder of uniquely named files
            out.write_bytes(z.read(m))
    tmp.unlink()
    done.write_text(src['sha256'])
    return f"{src['id']}: {sum(1 for _ in dest.iterdir()) - 1} files"


def fetch_file(src):
    dest = CACHE / src['id'] / src['file']
    if not dest.exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(get(src['url']))
    if hashlib.sha256(dest.read_bytes()).hexdigest() != src['sha256']:
        raise SystemExit(f"{src['id']}: checksum mismatch")
    return f"{src['id']}: 1 file"


def listing(src):
    tree = json.loads((CACHE / '_trees' / f"{src['id']}.json").read_text(encoding='utf8')) \
        if (CACHE / '_trees' / f"{src['id']}.json").exists() else None
    if tree is None:
        import subprocess
        out = subprocess.run(['gh', 'api', f"repos/{src['repo']}/git/trees/{src['sha']}?recursive=1"],
                             capture_output=True, check=True).stdout
        data = json.loads(out)
        if data.get('truncated'):
            raise SystemExit(f"{src['id']}: listing truncated")
        tree = [[e['path'], e['size']] for e in data['tree'] if e['type'] == 'blob']
        (CACHE / '_trees').mkdir(parents=True, exist_ok=True)
        (CACHE / '_trees' / f"{src['id']}.json").write_text(json.dumps(tree), encoding='utf8')
    inc = re.compile('|'.join(f'(?:{p})' for p in src['include']))
    exc = re.compile('|'.join(f'(?:{p})' for p in src['exclude'])) if src.get('exclude') else None
    return [(p, s) for p, s in tree if inc.search(p) and not (exc and exc.search(p))]


def fetch_one(src, path, size):
    dest = CACHE / src['id'] / path
    if dest.exists() and dest.stat().st_size == size:
        return 0
    data = get(raw(src['repo'], src['sha'], path))
    if data[:40].startswith(b'version https://git-lfs'):
        data = get(raw(src['repo'], src['sha'], path).replace('raw.githubusercontent.com', 'media.githubusercontent.com/media'))
    elif len(data) != size:
        raise IOError(f'{path}: {len(data)} != {size}')
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + '.part')
    tmp.write_bytes(data)
    tmp.replace(dest)
    return len(data)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only')
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    only = set(a.only.split(',')) if a.only else None
    jobs = []
    wanted = [s for s in SOURCES['sources'] if not only or s['id'] in only]
    bundles, wanted = [s for s in wanted if 'zip' in s], [s for s in wanted if 'zip' not in s]
    singles, wanted = [s for s in wanted if 'url' in s], [s for s in wanted if 'url' not in s]
    for s in singles:
        print(f"{s['id']:<14} CC0 ok {check_licence(s)[:10]}  one sound", flush=True)
        if not a.check:
            print(fetch_file(s), flush=True)
    for s in bundles:
        print(f"{s['id']:<14} CC0 ok {check_licence(s)[:10]}  release bundle", flush=True)
    with cf.ThreadPoolExecutor(12) as ex:                 # a refused licence raises here and stops everything
        checked = list(ex.map(lambda s: (s, check_licence(s), listing(s)), wanted))
    for src, lic, files in checked:
        print(f"{src['id']:<14} CC0 ok {lic[:10]}  {len(files):5d} files {sum(s for _, s in files) / 1048576:7.0f} MB", flush=True)
        jobs += [(src, p, s) for p, s in files]
    if a.check:
        return
    with cf.ThreadPoolExecutor(4) as ex:
        for line in ex.map(fetch_zip, bundles):
            print(line, flush=True)
    done = got = 0
    failed = []
    with cf.ThreadPoolExecutor(24) as ex:
        futs = {ex.submit(fetch_one, *j): j for j in jobs}
        for f in cf.as_completed(futs):
            done += 1
            try:
                got += f.result()
            except Exception as e:
                failed.append(futs[f][1])
                print('FAILED', futs[f][0]['id'], futs[f][1], e, flush=True)
            if done % 500 == 0:
                print(f'{done}/{len(jobs)}  {got / 1048576:.0f} MB', flush=True)
    print(f'DONE {done - len(failed)}/{len(jobs)} files, {got / 1048576:.0f} MB downloaded, {len(failed)} failed')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
