import { HE, FAMILIES } from './names.mjs'
const $ = id => document.getElementById(id)
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null && k !== false)); return e }
const q = o => new URLSearchParams(o)

const STATES = [['bad', 'לא בכיוון'], ['weak', 'חלש'], ['ok', 'סביר'], ['good', 'טוב'], ['untested', 'לא נבדק']]
const STATE = Object.fromEntries(STATES)
const VERDICT = { ok: 'מאושר', tune: 'לכוונן', rec: 'להקליט' }
const TASK_STATUS = [['open', 'פתוחה'], ['doing', 'בעבודה'], ['blocked', 'תקועה'], ['done', 'בוצעה']]
const WHO = { mario: 'מריו', claude: 'Claude', agents: 'סוכנים' }
const P = { project: null, items: [], filter: 'all', taskFilter: 'active', open: new Set() }

const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  .then(async r => { if (!r.ok) throw Error(await r.text()); return r.json() })
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true }, 2200) }

// ── stats ────────────────────────────────────────────────────────────────────
function stats() {
  const { lib, styles, git, status, tasks, ratings } = P.project
  const pct = lib.kb / lib.budgetKb * 100
  const count = s => Object.values(status).filter(x => x.state === s).length
  const open = tasks.filter(t => t.status !== 'done')
  const card = (title, big, small, bar) => el('div', { className: 'stat' }, el('span', { className: 'muted small', textContent: title }), el('b', { textContent: big }),
    small && el('p', { className: 'small muted', textContent: small }), bar)
  $('stats').replaceChildren(
    card('גודל הספרייה', `${(lib.kb / 1024).toFixed(2)} MB`, `${lib.count} כלים · תקציב ${lib.budgetKb / 1024} MB`,
      el('div', { className: 'bar' }, el('i', { className: pct > 90 ? 'warn' : '', style: `width:${Math.min(100, pct)}%` }))),
    card('מצב הכלים', `${count('bad') + count('weak')} דורשים עבודה`, STATES.map(([s, l]) => `${l} ${count(s)}`).join(' · ')),
    card('הדירוגים שלך', `${Object.keys(ratings).length} מתוך ${lib.count}`, Object.keys(ratings).length ? 'נשמרים ב-feedback/ratings.json' : 'עוד לא דורג אף כלי בחדר ההאזנה'),
    card('סגנונות בטווח 1dB', `${styles.within1} מתוך ${styles.count}`, styles.worst ? `הכי רחוק: ${styles.worst[0]} ${styles.worst[1] > 0 ? '+' : ''}${styles.worst[1]}dB` : ''),
    card('משימות פתוחות', String(open.length), `דחופות: ${open.filter(t => t.priority === 1).length} · אצלך: ${open.filter(t => t.who === 'mario').length}`),
    card('git', git.ahead ? `${git.ahead} לא נדחפו` : 'מסונכרן', `${git.dirty ? `${git.dirty} קבצים לא שמורים · ` : ''}אחרון: ${git.head.split(' ').slice(0, 3).join(' ')}`),
  )
}

// ── instruments ──────────────────────────────────────────────────────────────
function realism(st) {
  const r = st?.realism
  if (!r) return el('div', { className: 'real muted', textContent: 'לא נמדד' })
  return el('div', { className: 'real', title: `${r.judge ?? ''} · ${r.date ?? ''}` },
    el('span', {}, `שלנו ${r.ours}${r.ref != null ? ` · ייחוס ${r.ref}` : ''}`, r.prev != null ? el('span', { className: 'muted' }, ` (היה ${r.prev})`) : null),
    el('div', { className: 'meter' }, el('i', { style: `width:${r.ours * 10}%` }), r.ref != null ? el('u', { style: `left:${r.ref * 10}%` }) : null))
}
function ownerCell(key) {
  const r = P.project.ratings[key]
  if (!r) return el('span', { className: 'own muted', textContent: 'לא דורג' })
  return el('span', { className: 'own' }, r.verdict ? VERDICT[r.verdict] : '', r.stars ? ` ${'★'.repeat(r.stars)}` : '')
}

let player = null
function listen(btn, url) {
  if (player) { player.pause(); player.btn.classList.remove('on'); if (player.btn === btn) { player = null; return } }
  const a = new Audio(url); a.btn = btn; player = a
  btn.classList.add('on'); a.play().catch(e => toast(`שגיאה: ${e.message}`))
  a.onended = () => { btn.classList.remove('on'); if (player === a) player = null }
}

function detail(i, st) {
  const phrase = i.phrases[0]?.id
  const audio = lib => `/audio/phrase?${q({ lib, preset: i.key, id: phrase, v: lib === 'ours' ? i.hash : '' })}`
  const listenRow = el('div', { className: 'listen' },
    i.hasRef ? el('button', { className: 'btn', textContent: '▶ הייחוס', onclick: e => listen(e.currentTarget, audio('ref')) }) : el('span', { className: 'muted small', textContent: 'אין מקבילה בספריית הייחוס' }),
    el('button', { className: 'btn', textContent: '▶ שלנו', onclick: e => listen(e.currentTarget, audio('ours')) }),
    el('a', { className: 'btn', href: `/index.html#${i.key}`, textContent: 'פתח בחדר ההאזנה' }))
  const clips = (st?.clips ?? []).map(c => el('div', { className: 'clip' }, el('span', { textContent: c.path.split('/').pop() }),
    c.exists ? el('audio', { controls: true, preload: 'none', src: `/clips/${c.path.replace(/^listening\//, '').split('/').map(encodeURIComponent).join('/')}` }) : el('span', { textContent: 'הקובץ לא נמצא (התיקייה listening מקומית)' })))
  const block = (title, ...kids) => el('div', { className: 'block' }, el('h4', { textContent: title }), ...kids)

  const sel = el('select', { id: `state-${i.key}` }, ...STATES.map(([v, l]) => el('option', { value: v, textContent: l, selected: (st?.state ?? 'untested') === v })))
  const note = el('textarea', { rows: 3, value: st?.ownerNote ?? '', placeholder: 'מה אתה שומע, מה חשוב לך שיתוקן' })
  const saved = el('span', { className: 'saved' })
  const save = async () => {
    try { P.project.status[i.key] = { ...P.project.status[i.key], ...(await post('/api/status', { key: i.key, patch: { state: sel.value, ownerNote: note.value } })), clips: st?.clips ?? [] }; saved.textContent = 'נשמר'; render(); stats() }
    catch (e) { saved.textContent = `לא נשמר: ${e.message}` }
  }
  return el('div', { className: 'detail' },
    el('div', {},
      st?.summary ? block('מצב', el('p', { textContent: st.summary })) : null,
      st?.issues?.length ? block('מה עוד מסגיר אותו', el('ul', {}, ...st.issues.map(x => el('li', { textContent: x })))) : null,
      st?.next ? block('הצעד הבא', el('p', { textContent: st.next })) : null,
      st?.lastRound ? block('סבב אחרון', el('p', { textContent: `${st.lastRound.date} · ${st.lastRound.what}` })) : null,
      block('האזנה', listenRow, ...clips),
      block('פרטים', el('p', { className: 'small muted', textContent: `${i.kb}KB · ${i.method ?? ''}${i.styles.length && i.bank !== 128 ? ` · סגנונות: ${i.styles.join(', ')}` : ''}` }))),
    el('div', { className: 'edit' },
      el('h4', { textContent: 'ההערכה שלך' }),
      el('label', { htmlFor: sel.id, textContent: 'מצב' }), sel,
      el('label', { textContent: 'הערה' }), note,
      el('div', { className: 'row' }, el('button', { className: 'btn primary', textContent: 'שמור', onclick: save }), saved),
      el('p', { className: 'small', style: 'margin-top:10px', textContent: 'דירוג מלא (כוכבים, תגיות) נמצא בחדר ההאזנה.' })))
}

function render() {
  const { status } = P.project
  $('stateFilter').replaceChildren(...[['all', 'הכול'], ...STATES].map(([v, l]) =>
    el('button', { textContent: l, ariaPressed: String(P.filter === v), onclick: () => { P.filter = v; render() } })))
  const shown = P.items.filter(i => P.filter === 'all' || (status[i.key]?.state ?? 'untested') === P.filter)
  $('instCount').textContent = `${shown.length} כלים`
  $('families').replaceChildren(...FAMILIES.map(([fam, label]) => {
    const items = shown.filter(i => i.family === fam)
    if (!items.length) return null
    return el('section', { className: 'family' }, el('h2', { textContent: label }), ...items.map(i => {
      const st = status[i.key], s = st?.state ?? 'untested', isOpen = P.open.has(i.key)
      const box = el('div', { className: 'inst' })
      if (isOpen) box.setAttribute('open-row', '')
      box.append(el('button', { className: 'sum', ariaExpanded: String(isOpen), onclick: () => { isOpen ? P.open.delete(i.key) : P.open.add(i.key); render() } },
        el('i', { className: `st-dot st-${s}` }),
        el('span', { className: 'nm' }, el('b', { textContent: HE[i.key] ?? i.name }), el('span', { textContent: `${i.key} · ${i.kb}KB` })),
        el('span', {}, el('span', { className: `badge st-${s}`, textContent: STATE[s] })),
        realism(st),
        el('span', { className: 'summ', textContent: st?.ownerNote ? `ההערה שלך: ${st.ownerNote}` : (st?.summary ?? '') }),
        ownerCell(i.key)))
      if (isOpen) box.append(detail(i, st))
      return box
    }))
  }).filter(Boolean))
}

// ── tasks ────────────────────────────────────────────────────────────────────
function sessionPrompt(t) {
  const lines = [
    'פרויקט ספריית הסאונד העצמאית (custom-soundfont-v1 בתוך ear-training).',
    'קרא קודם את custom-soundfont-v1/docs/PROJECT.md, ואז את הרשומות הרלוונטיות ב-docs/status.json, docs/tasks.json, feedback/ratings.json ו-feedback/style-notes.json. הערות מריו ב-ownerNote גוברות על מדדים.',
    '',
    `המשימה (#${t.id}): ${t.title}`,
    t.area ? `כלים / תחום: ${t.area}` : null,
    t.notes ? `הערות: ${t.notes}` : null,
    '',
    t.who === 'agents' ? 'האצל את העבודה הכבדה לסוכני agy דרך agents/queue.py (פרומפט חדש ב-agents/prompts), ואמת בעצמך כשהם מסיימים.' : null,
    'עבוד לפי "איך עובדים בסשן" ב-PROJECT.md: אחרי כל שינוי צליל בנייה מחדש, md5 לכלים שלא בתחום, check_styles ושופט עיוור עצמאי (tools/judge.py).',
    'בסוף: עדכן את docs/status.json, את המשימה ב-docs/tasks.json ואת docs/HISTORY.md, שמור קבצי השוואה ב-listening/, ועשה commit מקומי לקבצים ספציפיים. לא לדחוף בלי אישור שלי.',
  ]
  return lines.filter(l => l != null).join('\n')
}
async function copyPrompt(t) {
  const text = sessionPrompt(t)
  $('promptText').textContent = text
  try { await navigator.clipboard.writeText(text) } catch { /* shown in the dialog anyway */ }
  $('promptDlg').showModal()
}
async function updateTask(op, task) {
  try { P.project.tasks = await post('/api/tasks', { op, task }); renderTasks(); stats() } catch (e) { toast(`לא נשמר: ${e.message}`) }
}
function renderTasks() {
  const F = [['active', 'פתוחות'], ['mario', 'אצלי'], ['done', 'בוצעו'], ['all', 'הכול']]
  $('taskFilter').replaceChildren(...F.map(([v, l]) => el('button', { textContent: l, ariaPressed: String(P.taskFilter === v), onclick: () => { P.taskFilter = v; renderTasks() } })))
  const keep = t => P.taskFilter === 'all' || (P.taskFilter === 'done' ? t.status === 'done' : t.status !== 'done' && (P.taskFilter !== 'mario' || t.who === 'mario'))
  const list = P.project.tasks.filter(keep).sort((a, b) => (a.status === 'done') - (b.status === 'done') || a.priority - b.priority || a.id - b.id)
  $('tasks').replaceChildren(...list.map(t => {
    const statusSel = el('select', { ariaLabel: 'מצב המשימה', onchange: e => updateTask('update', { id: t.id, status: e.target.value }) },
      ...TASK_STATUS.map(([v, l]) => el('option', { value: v, textContent: l, selected: t.status === v })))
    const prSel = el('select', { ariaLabel: 'עדיפות', onchange: e => updateTask('update', { id: t.id, priority: e.target.value }) },
      ...[1, 2, 3].map(v => el('option', { value: v, textContent: `עדיפות ${v}`, selected: t.priority === v })))
    const notes = el('div', { className: 'notes', textContent: t.notes || '' })
    const edit = () => {
      const ta = el('textarea', { rows: 3, value: t.notes || '' })
      notes.replaceChildren(ta, el('div', { className: 'row', style: 'margin-top:6px' },
        el('button', { className: 'btn', textContent: 'שמור הערה', onclick: () => updateTask('update', { id: t.id, notes: ta.value }) }),
        el('button', { className: 'btn ghost', textContent: 'ביטול', onclick: renderTasks })))
      ta.focus()
    }
    return el('li', { className: `task${t.status === 'done' ? ' done' : ''}` },
      el('span', { className: `pr p${t.priority}`, textContent: t.priority, title: 'עדיפות' }),
      el('div', {}, el('div', { className: 'tt', textContent: t.title }),
        el('div', { className: 'meta' }, el('span', { className: 'who', textContent: WHO[t.who] ?? t.who }), ` #${t.id} · ${t.area || ''} · נפתחה ${t.created}${t.done ? ` · בוצעה ${t.done}` : ''}`)),
      el('div', { className: 'ctl' }, statusSel, prSel,
        el('button', { className: 'btn', textContent: 'פרומפט לסשן', onclick: () => copyPrompt(t) }),
        el('button', { className: 'btn ghost', textContent: 'הערה', onclick: edit }),
        el('button', { className: 'btn ghost', textContent: 'מחק', onclick: () => { if (confirm(`למחוק את המשימה "${t.title}"?`)) updateTask('delete', { id: t.id }) } })),
      notes)
  }))
  if (!list.length) $('tasks').append(el('li', { className: 'muted', textContent: 'אין משימות כאן.' }))
}

// ── history (tiny markdown) ──────────────────────────────────────────────────
function inline(s) {
  const out = document.createDocumentFragment()
  for (const part of s.split(/(`[^`]+`|\*\*[^*]+\*\*)/)) {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 1) out.append(el('code', { textContent: part.slice(1, -1) }))
    else if (part.startsWith('**') && part.endsWith('**')) out.append(el('b', { textContent: part.slice(2, -2) }))
    else out.append(part)
  }
  return out
}
function markdown(md) {
  const root = document.createDocumentFragment(); let list = null, table = null
  for (const raw of md.split('\n')) {
    const line = raw.trim().startsWith('|') ? raw.trim() : raw
    if (!line.startsWith('|')) table = null
    if (!/^\s*- /.test(line)) list = null
    let m
    if ((m = line.match(/^(#{1,3}) (.*)/))) root.append(el(`h${m[1].length}`, {}, inline(m[2])))
    else if ((m = line.match(/^\s*- (.*)/))) { if (!list) root.append(list = el('ul')); list.append(el('li', {}, inline(m[1]))) }
    else if (line.startsWith('|')) {
      const cells = line.split('|').slice(1, -1).map(c => c.trim())
      if (cells.every(c => /^-+$/.test(c))) continue
      if (!table) { root.append(table = el('table')); table.append(el('tr', {}, ...cells.map(c => el('th', {}, inline(c))))) }
      else table.append(el('tr', {}, ...cells.map(c => el('td', {}, inline(c)))))
    } else if (line.trim()) root.append(el('p', {}, inline(line)))
  }
  return root
}

// ── boot ─────────────────────────────────────────────────────────────────────
function tab(name) {
  for (const b of document.querySelectorAll('.tabs button')) b.ariaPressed = String(b.dataset.tab === name)
  for (const p of document.querySelectorAll('.pane')) p.hidden = p.id !== `tab-${name}`
  history.replaceState(null, '', `#${name}`)
}
document.querySelector('.tabs').onclick = e => { if (e.target.dataset.tab) tab(e.target.dataset.tab) }
$('newTaskBtn').onclick = () => { $('newTask').hidden = false; $('newTask').elements.title.focus() }
$('cancelTask').onclick = () => { $('newTask').hidden = true }
$('newTask').onsubmit = async e => {
  e.preventDefault()
  const f = Object.fromEntries(new FormData(e.target))
  await updateTask('add', f); e.target.reset(); e.target.hidden = true
}
$('closePrompt').onclick = () => $('promptDlg').close()
$('copyAgain').onclick = async () => { try { await navigator.clipboard.writeText($('promptText').textContent); toast('הועתק') } catch { toast('ההעתקה נחסמה: סמן והעתק ידנית') } }

const get = u => fetch(u).then(r => { if (!r.ok) throw Error(`${u}: ${r.status}`); return r.json() })
Promise.all([get('/api/project'), get('/api/instruments')]).then(([project, items]) => {
  P.project = project; P.items = items
  stats(); render(); renderTasks(); $('history').replaceChildren(markdown(project.history))
  const t = location.hash.slice(1); if (['instruments', 'tasks', 'history'].includes(t)) tab(t)
}).catch(e => { document.body.append(el('p', { className: 'fatal', textContent: `הדשבורד לא נטען: ${e.message}` })) })
