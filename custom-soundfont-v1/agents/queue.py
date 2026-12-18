"""Run agy (Antigravity CLI) agents one prompt each, with a concurrency limit; wait for quota; re-run interrupted ones.

    python agents/queue.py <concurrency> <name>=<model> [<name>=<model> ...]
    e.g. python agents/queue.py 2 h_drums=gemini-4-neon-xhigh h_drive=gemini-4-neon-xhigh

Prompt: agents/prompts/<name>.md. Each agent runs in this folder (custom-soundfont-v1) with --sandbox,
CSF_REPO_ROOT=.cache/repo (run tools/make-mirror.sh first) and PYTHONUTF8=1.
Log per agent: .work/agent-logs/<name>.log; queue log: .work/agent-logs/queue.log.
An agent counts as done only if its log contains REPORT-COMPLETE (every prompt must ask for it as the last line);
otherwise it is re-run, up to 5 tries. A new agent is not started while the 5-hour pool is under 12% or the week under 2%.
"""
import subprocess, time, sys, os, datetime
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOGS = os.path.join(ROOT, '.work', 'agent-logs'); os.makedirs(LOGS, exist_ok=True)
AGY = os.path.expandvars(r'%LOCALAPPDATA%/agy/bin/agy.exe')
conc = int(sys.argv[1]); jobs = [j.split('=') for j in sys.argv[2:]]
def log(*a):
    line = datetime.datetime.now().strftime('%d.%m %H:%M ') + ' '.join(map(str, a)); print(line, flush=True)
    open(os.path.join(LOGS, 'queue.log'), 'a', encoding='utf8').write(line + '\n')
def quota(model='gemini'):
    bucket = 'Claude and GPT' if model.startswith('claude') else 'Gemini Models'
    try:
        o = subprocess.run([AGY, 'usage'], capture_output=True, text=True, timeout=60).stdout
        g = [l.split('\t') for l in o.splitlines() if l.startswith(bucket)]
        d = {('five' if 'Five' in l[1] else 'week'): int(l[2].strip('%')) for l in g}
        return d.get('five', 0), d.get('week', 0)
    except Exception as e: log('quota check failed', e); return 0, 0
env = {**os.environ, 'PYTHONUTF8': '1', 'CSF_REPO_ROOT': '.cache/repo'}
running = {}; tries = {}; pending = list(jobs); waiting = False
while pending or running:
    for n, (p, f, m) in list(running.items()):
        if p.poll() is None: continue
        f.close(); del running[n]
        t = open(os.path.join(LOGS, f'{n}.log'), encoding='utf8', errors='replace').read()
        if 'REPORT-COMPLETE' in t: log('DONE', n)
        elif tries[n] >= 5: log('GAVE UP', n)
        else: log('interrupted', n, '-> requeue;', t.strip()[-160:].replace('\n', ' ')); pending.insert(0, [n, m])
    while pending and len(running) < conc:
        five, week = quota(pending[0][1])
        if five < 12 or week < 2:
            if not waiting: log(f'waiting for quota (5h {five}%, week {week}%)'); waiting = True
            break
        waiting = False
        n, m = pending.pop(0); tries[n] = tries.get(n, 0) + 1
        f = open(os.path.join(LOGS, f'{n}.log'), 'w', encoding='utf8')
        prompt = open(os.path.join(ROOT, 'agents', 'prompts', f'{n}.md'), encoding='utf8').read()
        p = subprocess.Popen([AGY, '-p', prompt, '--model', m, '--mode', 'auto', '--sandbox'], cwd=ROOT, stdout=f, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, env=env)
        running[n] = (p, f, m); log('start', n, m, f'try {tries[n]} (5h {five}%, week {week}%)'); time.sleep(5)
    time.sleep(180 if waiting and not running else 20)
log('QUEUE FINISHED', quota())
