import { usePersistentState } from '../../utils/lastState';
import React, { useState, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { SongList } from './SongList.jsx'
import './PresetLibrary.css'

const FAVORITES_KEY = 'bt_preset_favorites'
const renamed = new Map([["Sweet Child O' Mine: ending", "Sweet Child O' Mine"], ['Free Bird: verse', 'Free Bird']])
function loadFavorites() {
  try {
    const list = JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]')
    return Array.isArray(list) ? [...new Set(list.map(title => renamed.get(title) ?? title))] : []
  } catch { return [] }
}

/** The shelves of the bank. Each is fetched when it is opened. */
const SHELVES = [
  { id: 'jazz', icon: '🎷', load: async () => { const res = await fetch('/data/jazz-standards.json'); if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json() } },
  { id: 'blues', icon: '🎸', load: async () => (await import('../../lib/charts/songbook.js')).songbook.blues() },
  { id: 'rock', icon: '🤘', load: async () => (await import('../../lib/charts/songbook.js')).songbook.rock() },
]
const cache = {}

/** The chord progressions that come with the app: jazz standards, blues, rock. */
export function PresetLibrary({ onLoadPreset }) {
  const { t } = useTranslation()
  const [savedShelf, setShelf] = usePersistentState('backing-library', 'activeLib', 'jazz')
  const shelf = SHELVES.some(s => s.id === savedShelf) ? savedShelf : 'jazz'
  const [songs, setSongs] = useState(cache[shelf] ?? null)
  const [error, setError] = useState(null)
  const [query, setQuery] = usePersistentState('backing-library', 'query', '')
  const [favorites, setFavorites] = useState(loadFavorites)
  const [filter, setFilter] = usePersistentState('backing-library', 'activeFilter', 'all') // 'all' | 'favorites'

  useEffect(() => {
    let live = true
    setSongs(cache[shelf] ?? null)
    setError(null)
    if (!cache[shelf]) {
      SHELVES.find(s => s.id === shelf).load()
        .then(list => { cache[shelf] = list; if (live) setSongs(list) })
        .catch(err => { if (live) setError(err.message) })
    }
    return () => { live = false }
  }, [shelf])

  const starred = useMemo(() => new Set(favorites), [favorites])
  const here = useMemo(() => (songs ?? []).filter(s => starred.has(s.title)).length, [songs, starred])
  const list = useMemo(() => (filter === 'favorites' ? (songs ?? []).filter(s => starred.has(s.title)) : songs ?? []), [songs, filter, starred])
  const toggleFavorite = ({ title }) => setFavorites(prev => {
    const next = prev.includes(title) ? prev.filter(x => x !== title) : [...prev, title]
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(next))
    return next
  })

  let headings = null
  if (shelf === 'rock') {
    headings = { song: t('backing.rock.song'), cycle: t('backing.rock.cycle'), excerpt: t('backing.rock.excerpt') }
  } else if (shelf === 'blues' && filter === 'all') {
    headings = { form: t('backing.shelf.forms'), song: t('backing.shelf.songs'), turnaround: t('backing.shelf.turnarounds') }
  }

  return (
    <div className="preset-library-panel embedded">
      <div className="lib-tabs" role="tablist">
        {SHELVES.map(({ id, icon }) => (
          <button key={id} type="button" role="tab" aria-selected={shelf === id} className={`lib-tab ${shelf === id ? 'active' : ''}`} data-testid={`shelf-${id}`} onClick={() => { setShelf(id); setQuery('') }}>
            {icon} {t(`backing.shelf.${id}`)}
          </button>
        ))}
      </div>
      {error ? <div className="lib-status lib-status--error">{t('backing.loadError', { message: error })}</div>
        : !songs ? <div className="lib-status">⏳ {t('backing.loadingLibrary')}</div>
        : (
          <SongList
            key={shelf}
            songs={list}
            query={query}
            onQuery={setQuery}
            onSelect={onLoadPreset}
            isFavorite={s => starred.has(s.title)}
            onFavorite={toggleFavorite}
            headings={headings}
            empty={filter === 'favorites' && !here ? t('backing.noFavorites') : null}
            extra={(
              <button type="button" className={`lib-filter-btn ${filter === 'favorites' ? 'active' : ''}`} aria-pressed={filter === 'favorites'} onClick={() => setFilter(f => (f === 'favorites' ? 'all' : 'favorites'))} title={t('backing.favoritesOnly')}>⭐ {here}</button>
            )}
          />
        )}
    </div>
  )
}
