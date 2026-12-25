import { usePersistentState } from '../../utils/lastState';
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GENRE_CATALOG, REMOVED_STYLE_ALIASES } from './useBackingTrackEngine'
import { formatNoteName } from '../../i18n/musicTerms'
import { deletePlaylist, listPlaylists, savePlaylist } from '../../lib/charts/importStore.js'
import { playSong } from '../../lib/charts/songStyle.js'
import { chartMeter } from '../../data/styleMeters.js'
import { progressionBarCount } from '../../utils/backingState.js'
import { IRealImport } from './IRealImport.jsx'
import { SongList } from './SongList.jsx'
import './MyProgressions.css'

const STORAGE_KEY = 'bt_my_progressions'
function loadProgressions() {
  try { const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); return Array.isArray(list) ? list : [] }
  catch { return [] }
}
const GENRE_LABELS = Object.fromEntries(GENRE_CATALOG.flatMap(cat => cat.subtypes.map(s => [s.id, s.label])))
const newId = kind => `${kind}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`

/** A song from iReal Pro as a saved progression: with the style, meter and tempo it is played in. */
function progressionOf(song, currentGenre) {
  const { genre, meter, tempo } = playSong(song, currentGenre)
  return { id: newId('prog'), name: song.title, chords: song.chords, tempo, genre, meter, key: song.key, barCount: progressionBarCount(song.chords, chartMeter(genre, meter).beats), createdAt: Date.now() }
}

/** The student's own shelf: saved progressions, and playlists brought from iReal Pro. */
export function MyProgressions({ currentState, onLoadProgression, onLoadSong }) {
  const { t, i18n } = useTranslation()
  const [isSaving, setIsSaving] = useState(false)
  const [importing, setImporting] = useState(false)
  const [saveName, setSaveName] = usePersistentState('backing-saved-draft', 'saveName', '')
  const [progressions, setProgressions] = useState(loadProgressions)
  const [playlists, setPlaylists] = useState([])
  const [openList, setOpenList] = usePersistentState('backing-library', 'playlist', null)
  const [query, setQuery] = useState('')
  const inputRef = useRef(null)
  useEffect(() => { listPlaylists().then(setPlaylists).catch(err => console.warn('[playlists]', err)) }, [])

  const keep = list => { localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); setProgressions(list) }
  const handleSave = () => {
    const name = saveName.trim()
    if (!name) return
    keep([{
      id: newId('prog'),
      name,
      chords: currentState.chords.map(c => ({ ...c, extensions: [...(c.extensions || [])] })),
      tempo: currentState.tempo,
      genre: currentState.genre,
      meter: currentState.meter ?? null,
      key: { ...currentState.selectedKey },
      barCount: currentState.barCount,
      ...(currentState.arrangement && { arrangement: currentState.arrangement }),
      createdAt: Date.now(),
    }, ...progressions])
    setSaveName('')
    setIsSaving(false)
  }
  const confirmDelete = name => window.confirm(t('backing.deleteProgression', { name }))
  const removeProgression = (prog, e) => { e.stopPropagation(); if (confirmDelete(prog.name)) keep(progressions.filter(p => p.id !== prog.id)) }
  const removePlaylist = async (list, e) => {
    e.stopPropagation()
    if (!confirmDelete(list.name)) return
    await deletePlaylist(list.id)
    setPlaylists(all => all.filter(p => p.id !== list.id))
  }

  // One song is saved like any progression and is ready to play; more than one become a playlist.
  const onSongs = async ({ name, songs }) => {
    if (songs.length === 1) {
      const prog = progressionOf(songs[0], currentState.genre)
      keep([prog, ...progressions])
      return
    }
    const list = { id: newId('list'), name: name || t('backing.ireal.playlist'), songs, at: Date.now() }
    await savePlaylist(list)
    setPlaylists(all => [list, ...all])
  }

  const keyLabel = prog => `${formatNoteName(prog.key.root, i18n.language)}${prog.key.type === 'minor' ? 'm' : ''}`
  const genreLabel = id => t(`backing.styles.${id}`, { defaultValue: GENRE_LABELS[id] || id })
  const opened = playlists.find(p => p.id === openList)

  if (opened) {
    return (
      <div className="my-prog-panel embedded">
        <div className="my-prog-header">
          <button type="button" className="my-prog-cancel-btn" onClick={() => { setOpenList(null); setQuery('') }} data-testid="playlist-back">{i18n.dir() === 'rtl' ? '→' : '←'} {t('backing.myProgressions')}</button>
          <bdi className="my-prog-title">{opened.name}</bdi>
        </div>
        <SongList songs={opened.songs} query={query} onQuery={setQuery} onSelect={onLoadSong} />
      </div>
    )
  }

  return (
    <div className="my-prog-panel embedded">
      <div className="my-prog-header">
        <button type="button" className="my-prog-save-btn" aria-expanded={isSaving} onClick={() => { setIsSaving(s => !s); setImporting(false); setTimeout(() => inputRef.current?.focus(), 100) }}>+ {t('backing.saveCurrent')}</button>
        <button type="button" className="my-prog-cancel-btn" aria-expanded={importing} onClick={() => { setImporting(s => !s); setIsSaving(false) }} data-testid="ireal-open">{t('backing.ireal.open')}</button>
      </div>

      {isSaving && (
        <div className="my-prog-save-row">
          <input ref={inputRef} className="my-prog-save-input" type="text" placeholder={t('backing.progressionName')} value={saveName} onChange={e => setSaveName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleSave() }} />
          <button className="my-prog-confirm-btn" onClick={handleSave} disabled={!saveName.trim()}>{t('common.save')}</button>
          <button className="my-prog-cancel-btn" onClick={() => { setIsSaving(false); setSaveName('') }}>{t('common.cancel')}</button>
        </div>
      )}
      {importing && <IRealImport onSongs={onSongs} onClose={() => setImporting(false)} />}

      <div className="my-prog-list">
        {playlists.map(list => (
          <div key={list.id} className="my-prog-item" data-testid="playlist" onClick={() => setOpenList(list.id)}>
            <div className="my-prog-item-info">
              <span className="my-prog-item-title">📁 <bdi>{list.name}</bdi></span>
              <span className="my-prog-item-meta">iReal Pro · {t('common.songs', { count: list.songs.length })}</span>
            </div>
            <button className="my-prog-delete-btn" onClick={e => removePlaylist(list, e)} title={t('common.delete')}>🗑️</button>
          </div>
        ))}
        {progressions.map(prog => (
          <div key={prog.id} className="my-prog-item" onClick={() => onLoadProgression(prog)}>
            <div className="my-prog-item-info">
              <span className="my-prog-item-title">{prog.name}</span>
              <span className="my-prog-item-meta">
                {keyLabel(prog)} · {prog.tempo}♩ · {genreLabel(REMOVED_STYLE_ALIASES[prog.genre] ?? prog.genre)} · {t('common.bars', { count: prog.barCount })}
              </span>
            </div>
            <button className="my-prog-delete-btn" onClick={e => removeProgression(prog, e)} title={t('common.delete')}>🗑️</button>
          </div>
        ))}
        {!progressions.length && !playlists.length && <div className="my-prog-empty">{t('backing.noSaved')}</div>}
      </div>
    </div>
  )
}
