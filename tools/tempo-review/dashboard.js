const byId = id => document.getElementById(id)
const ui = Object.fromEntries([
  'search', 'category', 'filter', 'styles', 'progress', 'progress-label', 'style-name',
  'style-category', 'style-english', 'meter', 'chords', 'mixes', 'now-playing',
  'player', 'loop', 'audio-error', 'note', 'done', 'save-state', 'retry', 'prev', 'next', 'load-error',
].map(id => [id, byId(id)]))
const genres = { jazz: 'ג׳אז', latin: 'לטיני ועולם', blues: 'בלוז', rock: 'רוק ופופ', country: 'קאנטרי' }
const blank = { note: '', done: false }
const saves = new Map()
let catalog
let reviews
let style
let currentMix

async function request(url, options) {
  const response = await fetch(url, options)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

function node(tag, label, className) {
  const element = document.createElement(tag)
  if (label) element.textContent = label
  if (className) element.className = className
  return element
}

function reviewFor(id) {
  return reviews[id] ?? blank
}

function searchText(value) {
  return value.trim().toLowerCase().replace(/['’׳]/g, '')
}

function filteredStyles() {
  const term = searchText(ui.search.value)
  return catalog.filter(item => {
    if (ui.category.value && ui.category.value !== item.category) return false
    const names = item.id === 'jazz_gypsy' ? `${item.name} ${item.label} ג׳יפסי` : `${item.name} ${item.label}`
    if (term && !searchText(names).includes(term)) return false
    const review = reviewFor(item.id)
    if (ui.filter.value === 'pending') return !review.done
    if (ui.filter.value === 'done') return review.done
    if (ui.filter.value === 'notes') return Boolean(review.note.trim())
    return true
  })
}

function renderList() {
  const focused = document.activeElement?.dataset.style
  const checked = catalog.filter(item => reviewFor(item.id).done).length
  ui.progress.max = catalog.length
  ui.progress.value = checked
  ui['progress-label'].textContent = `${checked} מתוך ${catalog.length} נבדקו`
  const list = filteredStyles()
  ui.styles.replaceChildren()
  for (const item of list) {
    const review = reviewFor(item.id)
    const button = node('button', null, 'style-link')
    button.dataset.style = item.id
    button.setAttribute('aria-current', String(item.id === style.id))
    const title = node('span', item.name)
    title.append(node('small', item.name === item.label ? genres[item.category] : item.label))
    const unsaved = saves.get(item.id)
    const status = unsaved?.error ? 'שגיאת שמירה' : review.done ? 'נבדק' : review.note.trim() ? 'הערה' : ''
    button.append(title, node('span', status, review.done ? 'flag done' : 'flag'))
    ui.styles.append(button)
  }
  if (!list.length) ui.styles.append(node('p', 'אין סגנונות שמתאימים לסינון.', 'empty'))
  if (focused) ui.styles.querySelector(`[data-style="${focused}"]`)?.focus({ preventScroll: true })
  ui.prev.disabled = !neighbor(list, -1)
  ui.next.disabled = !neighbor(list, 1)
}

function neighbor(list, direction) {
  const position = catalog.indexOf(style)
  const sorted = direction < 0 ? [...list].reverse() : list
  return sorted.find(item => (catalog.indexOf(item) - position) * direction > 0)
}

function updateSaveStatus() {
  const save = saves.get(style.id)
  ui.retry.hidden = !save?.error
  ui['save-state'].textContent = save?.error ? 'השמירה נכשלה' : save ? 'שומר…'
    : reviewFor(style.id).updatedAt ? 'נשמר בקובץ המקומי' : 'שמירה אוטומטית'
}

function saveReview(id) {
  const save = saves.get(id)
  if (!save || save.sending) return
  clearTimeout(save.timer)
  const value = reviewFor(id)
  save.sending = true
  save.error = false
  request(`/api/reviews/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
    keepalive: true,
  }).then(result => {
    save.sending = false
    if (reviewFor(id) === value) {
      reviews[id] = result
      saves.delete(id)
    } else {
      saveReview(id)
    }
  }).catch(() => {
    save.sending = false
    save.error = true
  }).finally(() => {
    updateSaveStatus()
    renderList()
  })
}

function edit({ immediate = false } = {}) {
  const id = style.id
  reviews[id] = { note: ui.note.value, done: ui.done.checked }
  const save = saves.get(id) ?? {}
  saves.set(id, save)
  clearTimeout(save.timer)
  if (immediate) saveReview(id)
  else save.timer = setTimeout(() => saveReview(id), 250)
  updateSaveStatus()
}

function showSelection() {
  for (const button of ui.mixes.querySelectorAll('button')) {
    const selected = button.dataset.mix === currentMix?.mix
    button.setAttribute('aria-pressed', String(selected))
    button.firstChild.textContent = selected && !ui.player.paused ? '❚❚' : '▶'
  }
}

async function playMix(button) {
  const mix = button.dataset.mix
  const bpm = Number(button.dataset.bpm)
  ui['audio-error'].textContent = ''
  if (currentMix?.mix === mix) {
    if (!ui.player.paused) return ui.player.pause()
  } else {
    const position = currentMix?.bpm === bpm && !ui.player.ended ? ui.player.currentTime : 0
    currentMix = { mix, bpm }
    ui.player.src = `/audio/${style.id}-${mix}.mp3`
    ui.player.currentTime = position
    ui['now-playing'].textContent = `${button.dataset.label} · ${bpm} BPM`
    showSelection()
  }
  try {
    await ui.player.play()
  } catch (error) {
    if (error.name !== 'AbortError') ui['audio-error'].textContent = 'ההקלטה לא נטענה. אפשר לנסות שוב.'
  }
}

function renderMixes() {
  ui.mixes.replaceChildren()
  const groups = [
    ['מקור', style.base, [['original', 'עיבוד מקורי']]],
    ['תרגול איטי', style.slow, [['slow-plain', 'האטה רגילה'], ['slow-adapted', 'עיבוד חדש']]],
    ['נגינה מהירה', style.fast, [['fast-plain', 'האצה רגילה'], ['fast-adapted', 'עיבוד חדש']]],
  ]
  for (const [name, bpm, mixes] of groups) {
    const group = node('section', null, 'mix')
    const heading = node('h3', name)
    const tempoLabel = node('bdi', `${bpm} BPM`, 'bpm')
    tempoLabel.dir = 'ltr'
    heading.append(tempoLabel)
    group.append(heading)
    for (const [mix, label] of mixes) {
      const button = node('button')
      Object.assign(button.dataset, { mix, label, bpm })
      button.setAttribute('aria-label', `${label} · ${bpm} BPM`)
      const icon = node('span', '▶', 'play-mark')
      icon.setAttribute('aria-hidden', 'true')
      button.append(icon, document.createTextNode(label))
      group.append(button)
    }
    ui.mixes.append(group)
  }
  showSelection()
}

function select(item) {
  if (!item || item.id === style?.id) return
  if (style) saveReview(style.id)
  style = item
  currentMix = null
  ui.player.pause()
  ui.player.removeAttribute('src')
  ui.player.load()
  ui['now-playing'].textContent = 'בחר גרסה להאזנה'
  ui['audio-error'].textContent = ''
  history.replaceState(null, '', '#' + item.id)
  ui['style-name'].textContent = item.name
  ui['style-english'].textContent = item.label === item.name ? '' : item.label
  ui['style-category'].textContent = genres[item.category]
  ui.meter.textContent = item.meter
  ui.chords.replaceChildren(...item.chords.map(chord => node('b', chord)))
  const review = reviewFor(item.id)
  ui.note.value = review.note
  ui.done.checked = review.done
  renderMixes()
  renderList()
  updateSaveStatus()
}

try {
  [catalog, reviews] = await Promise.all([request('/catalog.json'), request('/api/reviews')])
  catalog = catalog.map(item => item.category === 'reggae' ? { ...item, category: 'latin' } : item)
  catalog.sort((a, b) => Object.keys(genres).indexOf(a.category) - Object.keys(genres).indexOf(b.category))
  for (const [key, label] of Object.entries(genres)) ui.category.add(new Option(label, key))
  ui.styles.addEventListener('click', event => {
    const id = event.target.closest('[data-style]')?.dataset.style
    select(catalog.find(item => item.id === id))
    ui.styles.querySelector('[aria-current=true]')?.focus({ preventScroll: true })
  })
  ui.mixes.addEventListener('click', event => {
    const button = event.target.closest('[data-mix]')
    if (button) playMix(button)
  })
  for (const event of ['play', 'pause', 'ended']) ui.player.addEventListener(event, showSelection)
  ui.loop.addEventListener('change', () => { ui.player.loop = ui.loop.checked })
  ui.note.addEventListener('input', () => edit())
  ui.note.addEventListener('blur', () => saveReview(style.id))
  ui.done.addEventListener('change', () => edit({ immediate: true }))
  ui.retry.addEventListener('click', () => { saveReview(style.id); updateSaveStatus() })
  for (const element of [ui.search, ui.category, ui.filter]) element.addEventListener('input', renderList)
  function step(direction) {
    select(neighbor(filteredStyles(), direction))
    ui.styles.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }
  ui.prev.addEventListener('click', () => step(-1))
  ui.next.addEventListener('click', () => step(1))
  window.addEventListener('beforeunload', event => {
    for (const id of saves.keys()) saveReview(id)
    if (saves.size) event.preventDefault()
  })
  select(catalog.find(item => item.id === location.hash.slice(1)) ?? catalog.find(item => !reviewFor(item.id).done) ?? catalog[0])
  document.querySelector('.workspace').hidden = false
  ui.styles.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
} catch {
  ui['load-error'].textContent = 'לא ניתן לטעון את לוח ההאזנה או את קובץ ההערות. בדוק ששרת הדשבורד פועל.'
}
