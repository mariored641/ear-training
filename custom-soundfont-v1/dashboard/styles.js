const $ = id => document.getElementById(id)
const paths = {
  search: '<circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5"/>',
  flag: '<path d="M5 21V4q3-2 7 0t8 0v10q-4 2-8 0t-7 0"/>',
  tempo: '<path d="m9 4-5 17h16L15 4ZM6 16h12m-6 0 7-12"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9ZM16 9q3 3 0 6m3-9q5 6 0 12"/>',
  muted: '<path d="M4 9v6h4l5 4V5L8 9Zm13 1 5 5m-5 0 5-5"/>',
  play: '<path fill="currentColor" d="M7 4v16l13-8Z"/>',
  pause: '<path stroke-width="4.5" d="M8 5v14m8-14v14"/>',
  prev: '<path d="M5 5v14"/><path fill="currentColor" d="M19 5v14L8 12Z"/>',
  next: '<path d="M19 5v14"/><path fill="currentColor" d="M5 5v14l11-7Z"/>',
  repeat: '<path d="M4 12V9a3 3 0 0 1 3-3h13m-4-4 4 4-4 4m4 2v3a3 3 0 0 1-3 3H4m4-4-4 4 4 4"/>',
  eq: '<path stroke-width="2.5" d="M4 9v6m5-11v16m6-13v10m5-7v4"/>',
  done: '<path d="m5 12 4 4L19 6"/>', close: '<path d="m6 6 12 12M6 18 18 6"/>',
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.innerHTML = paths[name]
  return svg
}
for (const i of document.querySelectorAll('[data-icon]')) i.replaceWith(icon(i.dataset.icon))
function el(tag, cls, text) {
  const node = document.createElement(tag)
  node.className = cls
  if (text != null) node.textContent = text
  return node
}
const genres = {
  all: ['הכול'], rock: ['רוק ופופ','#e9a17e'], jazz: ['ג׳אז','#86c5b6'],
  latin: ['מוזיקת עולם','#ecb378'], blues: ['בלוז','#85b4dd'],
  country: ['קאנטרי','#d5be85'], generative: ['גנרטיבי','#b5c986'],
  template: ['מתוך שירים','#c1a4dd'], ambient: ['אמביינט','#8ebccc'],
}
const fmt = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
const pressed = id => $(id).getAttribute('aria-pressed') === 'true'
const press = (id, on) => $(id).setAttribute('aria-pressed', String(on))
const saved = key => { try { return localStorage.getItem('room:' + key) } catch { return null } }
function save(key, value) { try { localStorage.setItem('room:' + key, value) } catch {} }
async function request(url, options) {
  const res = await fetch(url, options)
  if (!res.ok) throw Error('Request failed: ' + res.status)
  return res
}
const audio = new Audio()
let songs = [], notes = [], heard = new Set(), genre = 'all', current, version
let loading, ready = false, wantsPlay = false, objectURL, peaks = [], activeNote
const marked = id => notes.some(n => n.style === id)
function visible() {
  const q = $('search').value.trim().toLowerCase()
  return songs.filter(s => (genre === 'all' || s.genre === genre) &&
    (!pressed('flagged') || marked(s.id)) && [s.label, s.id, genres[s.genre][0]].join(' ').toLowerCase().includes(q))
}

function list(scroll = false) {
  const rows = visible()
  const picker = $('stylePick')
  picker.replaceChildren(...rows.map(s => new Option(s.label, s.id)))
  if (!rows.includes(current)) picker.prepend(new Option(rows.length ? 'בחירת סגנון' : 'אין תוצאות', ''))
  picker.value = rows.includes(current) ? current.id : ''
  picker.disabled = !rows.length
  $('count').textContent = rows.length + ' סגנונות'
  $('heard').textContent = 'הושמעו ' + rows.filter(s => heard.has(s.id)).length + ' מתוך ' + rows.length
  const tracks = $('tracks')
  const oldTop = tracks.scrollTop
  const focus = document.activeElement?.dataset.song
  tracks.replaceChildren()
  for (const [i, song] of rows.entries()) {
    const selected = song === current
    const row = el('button','track')
    row.dataset.song = song.id
    row.setAttribute('aria-current', String(selected))
    const num = el('span','num')
    if (selected) num.append(icon('eq'))
    else if (heard.has(song.id)) {
      const check = icon('done')
      check.classList.add('done')
      num.append(check)
      num.title = 'הושמע'
    } else num.textContent = String(i + 1).padStart(2,'0')
    const title = el('span','title')
    const name = el('b','',song.label)
    name.dir = 'ltr'
    title.append(name,el('small','',genres[song.genre][0]))
    row.append(num,title)
    if (marked(song.id)) {
      const flag = icon('flag')
      flag.classList.add('hasNote')
      row.append(flag)
    }
    const bpm = el('span','bpm',song.tempo + ' BPM')
    bpm.dir = 'ltr'
    row.append(bpm)
    row.onclick = () => {
      if (current === song) toggle()
      else choose(song,true)
      if (matchMedia('(max-width:840px)').matches) window.scrollTo(0,0)
    }
    tracks.append(row)
    if (focus === song.id) row.focus({preventScroll:true})
  }
  if (!rows.length) tracks.append(el('p','empty',pressed('flagged') ? 'אין סימונים בבחירה הזו' : 'לא נמצאו סגנונות'))
  tracks.scrollTop = oldTop
  if (scroll) {
    const active = tracks.querySelector('[aria-current=true]')
    if (active) {
      const {top,bottom} = active.getBoundingClientRect()
      const box = tracks.getBoundingClientRect()
      if (top < box.top) tracks.scrollTop += top - box.top - 5
      if (bottom > box.bottom) tracks.scrollTop += bottom - box.bottom + 5
    }
  }
  $('next').disabled = $('prev').disabled = !rows.length
}
function filters() {
  for (const [key,[label]] of Object.entries(genres)) {
    $('genrePick').add(new Option(key === 'all' ? 'כל הז׳אנרים' : label,key))
    const btn = el('button','',label)
    btn.setAttribute('aria-pressed',String(key === genre))
    btn.onclick = () => {
      genre = key
      $('genrePick').value = key
      for (const b of $('genres').children) b.setAttribute('aria-pressed',String(b === btn))
      $('search').value = ''
      $('tracks').scrollTop = 0
      const rows = visible()
      if (rows.length && !rows.includes(current)) choose(rows[0],wantsPlay)
      else list(true)
    }
    $('genres').append(btn)
  }
  $('genrePick').onchange = e => $('genres').children[e.target.selectedIndex].click()
  $('stylePick').onchange = e => {
    const song = songs.find(s => s.id === e.target.value)
    if (song) choose(song,true)
  }
  $('search').oninput = () => { $('tracks').scrollTop = 0; list() }
  $('flagged').onclick = () => {
    press('flagged', !pressed('flagged'))
    const rows = visible()
    if (rows.length && !rows.includes(current)) choose(rows[0],wantsPlay)
    else list(true)
  }
}

// The dashboard renderer emits stereo PCM16 with a 44-byte WAV header.
function envelope(buffer) {
  const pcm = new Int16Array(buffer,44)
  const result = []
  const step = Math.ceil(pcm.length/1100)
  for (let i=0; i<pcm.length; i+=step) {
    let peak = 0
    for (let j=i; j<Math.min(pcm.length,i+step); j++) peak = Math.max(peak,Math.abs(pcm[j]))
    result.push(peak)
  }
  const max = Math.max(...result,1)
  return result.map(p => Math.pow(p/max,.65))
}
function wave() {
  const c = $('wave'), ctx = c.getContext('2d')
  const w = c.clientWidth, h = c.clientHeight, dpr = window.devicePixelRatio
  if (c.width !== Math.round(w*dpr) || c.height !== Math.round(h*dpr)) {
    c.width = Math.round(w*dpr)
    c.height = Math.round(h*dpr)
  }
  ctx.setTransform(dpr,0,0,dpr,0,0)
  ctx.clearRect(0,0,w,h)
  const progress = ready ? audio.currentTime/audio.duration : 0
  const n = Math.floor(w/5)
  for (let i=0; i<n; i++) {
    const start = Math.floor(i*peaks.length/n), end = Math.floor((i+1)*peaks.length/n)
    const bar = 3 + (h-4)*Math.max(0,...peaks.slice(start,end))
    ctx.fillStyle = i/n < progress ? '#efbd76' : '#888f83'
    ctx.beginPath()
    ctx.roundRect(i*w/n,(h-bar)/2,3,bar,1.5)
    ctx.fill()
  }
  ctx.fillStyle = '#ffcf8b'
  if (ready) ctx.fillRect(Math.min(w-2,w*progress),0,2,h)
}
function tick() {
  const t = ready ? audio.currentTime : 0
  $('now').textContent = $('markTime').textContent = fmt(t)
  $('seek').value = t
  $('seek').setAttribute('aria-valuetext',fmt(t))
  wave()
}
function transport() {
  const label = wantsPlay ? 'השהיה' : 'ניגון'
  $('play').setAttribute('aria-label',label)
  $('play').title = label + ' (רווח)'
  $('play').replaceChildren(icon(wantsPlay ? 'pause' : 'play'))
  document.body.classList.toggle('playing',ready && !audio.paused)
}
async function start() {
  wantsPlay = true
  transport()
  if (!ready) return
  const signal = loading.signal
  try {
    await audio.play()
    if (!signal.aborted) $('state').textContent = ''
  } catch (e) {
    if (signal.aborted || e.name === 'AbortError') return
    pause()
    $('state').textContent = 'לחצו על ניגון כדי להמשיך'
  }
}
function pause() { wantsPlay = false; audio.pause(); transport() }
function toggle() {
  if (wantsPlay) pause()
  else if (!ready && !loading) choose(current,true)
  else start()
}
function move(step, automatic = false) {
  const rows = visible()
  const i = rows.indexOf(current)
  if (!rows.length || (automatic && i === rows.length - 1)) { pause(); return }
  const song = rows[i < 0 ? 0 : (i+step+rows.length)%rows.length]
  choose(song,true)
}
async function choose(song, play) {
  loading?.abort()
  loading = new AbortController()
  const {signal} = loading
  pause()
  ready = false
  audio.removeAttribute('src')
  audio.load()
  if (objectURL) URL.revokeObjectURL(objectURL)
  objectURL = null
  current = song
  peaks = []
  history.replaceState(null,'','#'+song.id)
  save('last',song.id)
  document.title = song.label + ' · חדר האזנה'
  $('name').textContent = song.label
  $('name').classList.toggle('long',song.label.length > 16)
  $('genre').textContent = genres[song.genre][0]
  document.documentElement.style.setProperty('--accent',genres[song.genre][1])
  $('tempo').textContent = song.tempo
  $('meter').textContent = song.timeSignature
  $('bars').textContent = song.bars + ' תיבות'
  $('duration').textContent = '–:––'
  $('state').textContent = 'מכין את הקטע…'
  $('seek').disabled = $('mark').disabled = true
  wantsPlay = play
  transport()
  tick()
  list(true)
  showNotes()
  try {
    const response = await request('/audio/band?style='+encodeURIComponent(song.id),{signal})
    const buffer = await response.arrayBuffer()
    if (signal.aborted) return
    setVersion(response.headers.get('X-Pack-Version'))
    peaks = envelope(buffer)
    objectURL = URL.createObjectURL(new Blob([buffer],{ type:'audio/wav' }))
    audio.src = objectURL
    audio.load()
  } catch (e) {
    if (!signal.aborted) failed()
  }
}
function failed() {
  pause()
  loading = null
  ready = false
  $('seek').disabled = $('mark').disabled = true
  $('state').textContent = 'הטעינה נכשלה. לחצו לניסיון נוסף'
}
audio.onerror = () => { if (objectURL && audio.src === objectURL) failed() }
audio.onloadedmetadata = () => {
  if (audio.src !== objectURL || !Number.isFinite(audio.duration)) return
  ready = true
  $('seek').disabled = $('mark').disabled = false
  $('duration').textContent = fmt(audio.duration)
  $('seek').max = audio.duration
  $('state').textContent = ''
  tick()
  showNotes()
  if (wantsPlay) start()
}
audio.onplaying = audio.onpause = transport
audio.ontimeupdate = tick
audio.onended = () => {
  if (!ready) return
  if (!audio.muted && audio.volume > 0) {
    heard.add(current.id)
    save('listened:'+version,JSON.stringify([...heard]))
  }
  list()
  if (pressed('auto')) move(1,true)
  else pause()
}
function seek(t) { if (ready) { audio.currentTime = Math.min(t,audio.duration); tick() } }
$('seek').oninput = e => seek(Number(e.target.value))
$('play').onclick = toggle
$('prev').onclick = () => move(-1)
$('next').onclick = () => move(1)
$('loop').onclick = () => {
  audio.loop = !audio.loop
  press('loop',audio.loop)
  if (audio.loop) press('auto',false)
}
$('auto').onclick = () => {
  press('auto',!pressed('auto'))
  if (pressed('auto')) { audio.loop = false; press('loop',false) }
}
function volume() {
  $('volume').value = audio.muted ? 0 : audio.volume
  const silent = audio.muted || !audio.volume
  $('mute').replaceChildren(icon(silent?'muted':'volume'))
  $('mute').title = silent ? 'הפעלת שמע' : 'השתקה'
  $('mute').setAttribute('aria-label',$('mute').title)
}
audio.volume = Number(saved('volume') ?? .8)
volume()
$('mute').onclick = () => {
  if (!audio.volume) { audio.volume = .8; audio.muted = false }
  else audio.muted = !audio.muted
  volume()
}
$('volume').oninput = e => { audio.muted = false; audio.volume = Number(e.target.value); save('volume',audio.volume); volume() }
new ResizeObserver(wave).observe($('wave'))

async function annotate(data) {
  const response = await request('/api/style-notes',{
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data),
  })
  notes = await response.json()
  showNotes()
  list()
}
function showNotes() {
  const panel = $('notes')
  panel.replaceChildren()
  $('pins').replaceChildren()
  const items = notes.filter(n => n.style === current.id).sort((a,b) => a.time-b.time)
  if (!items.length) panel.append(el('p','','שמעת משהו מוזר? אפשר לסמן את הרגע ולחזור אליו אחר כך.'))
  for (const note of items) {
    const row = el('div','note')
    const jump = el('button','')
    jump.disabled = !ready
    jump.onclick = () => { seek(Math.max(note.time-2,0)); start() }
    jump.title = 'האזנה משתי שניות לפני הסימון'
    const time = el('time','',fmt(note.time))
    time.dir = 'ltr'
    jump.append(time,el('span','',note.text || 'לבדיקה'))
    if (note.version !== version) jump.append(el('small','','גרסה קודמת'))
    const remove = el('button','iconbutton')
    remove.setAttribute('aria-label','מחיקת סימון '+fmt(note.time))
    remove.title = 'מחיקת סימון'
    remove.append(icon('close'))
    remove.onclick = async () => {
      if (!confirm('למחוק את הסימון ב־'+fmt(note.time)+'?')) return
      try { await annotate({remove:note.id}) }
      catch { $('state').textContent = 'לא ניתן למחוק את הסימון' }
    }
    row.append(jump,remove)
    panel.append(row)
    if (ready) {
      const pin = el('button','pin')
      pin.title = fmt(note.time)+' '+note.text
      pin.setAttribute('aria-label',pin.title)
      pin.style.left = Math.min(100,note.time/audio.duration*100)+'%'
      pin.onclick = jump.onclick
      $('pins').append(pin)
    }
  }
}
$('mark').onclick = () => {
  activeNote = { style:current.id, time:+audio.currentTime.toFixed(2), version, resume:wantsPlay }
  pause()
  $('where').textContent = current.label+' · '+fmt(activeNote.time)
  $('comment').value = $('saveError').textContent = ''
  $('editor').showModal()
  $('comment').focus()
}
$('cancel').onclick = () => $('editor').close()
$('editor').onclose = () => {
  if (activeNote.resume && activeNote.style === current.id) start()
  activeNote = null
}
$('noteForm').onsubmit = async event => {
  event.preventDefault()
  $('save').disabled = true
  try {
    await annotate({...activeNote,text:$('comment').value})
    $('editor').close()
  } catch { $('saveError').textContent = 'השמירה נכשלה. אפשר לנסות שוב.' }
  finally { $('save').disabled = false }
}
document.addEventListener('keydown',e => {
  if (!current || e.altKey || e.ctrlKey || e.metaKey || $('editor').open || e.target.matches('input,textarea')) return
  if (e.code === 'Space' && !e.target.matches('button')) { e.preventDefault();toggle() }
  if (e.code === 'ArrowRight') seek(audio.currentTime+5)
  if (e.code === 'ArrowLeft') seek(Math.max(0,audio.currentTime-5))
})
function setVersion(next) {
  if (next === version) return
  version = next
  $('library').title = 'גרסת הספרייה · '+version
  heard = new Set(JSON.parse(saved('listened:'+version) || '[]'))
  if (current) list()
}
try {
  const data = await (await request('/api/styles')).json()
  notes = data.notes
  setVersion(data.version)
  const order = Object.keys(genres)
  songs = data.styles.sort((a,b) => order.indexOf(a.genre)-order.indexOf(b.genre) ||
    Number(b.id === 'rock_power') - Number(a.id === 'rock_power') || a.label.localeCompare(b.label))
  const id = location.hash.slice(1) || saved('last') || 'rock_power'
  filters()
  $('layout').hidden = false
  choose(songs.find(s => s.id === id) || songs[0],false)
} catch (e) { console.error(e); $('fatal').hidden = false }
