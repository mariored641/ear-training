import React, { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNoteName } from '../../i18n/musicTerms'
import './PresetLibrary.css'

const PAGE = 120

/** A searchable list of songs: a shelf of the bank, or a playlist the student brought from iReal Pro. */
export function SongList({ songs, onSelect, query, onQuery, isFavorite, onFavorite, extra = null, empty, headings = null, inputRef }) {
  const { t, i18n } = useTranslation()
  const [shown, setShown] = useState(PAGE)
  const found = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return songs
    return songs.filter(s => { const text = `${s.title} ${s.composer} ${s.he ?? ''}`.toLowerCase(); return words.every(w => text.includes(w)) })
  }, [songs, query])
  const he = i18n.language?.startsWith('he')
  const keyLabel = song => `${formatNoteName(song.key.root, 'en')}${song.key.type === 'minor' ? 'm' : ''}`
  let heading = null
  return (
    <>
      <div className="lib-search-row">
        <input ref={inputRef} className="lib-search" type="text" placeholder={t('backing.search')} value={query} onChange={e => { onQuery(e.target.value); setShown(PAGE) }} />
        {extra}
      </div>
      <div className="lib-count">{t('common.songs', { count: found.length })}</div>
      <div className="lib-list" onScroll={e => { const el = e.currentTarget; if (el.scrollTop + el.clientHeight > el.scrollHeight - 300) setShown(n => (n < found.length ? n + PAGE : n)) }}>
        {found.slice(0, shown).map((song, i) => {
          const head = headings && song.group !== heading ? (heading = song.group) : null
          const meta = [song.composer, he && song.he, keyLabel(song), song.style, song.tempo ? `${song.tempo} bpm` : ''].filter(Boolean)
          return (
            <React.Fragment key={song.id ?? `${song.title}|${i}`}>
              {head && <h4 className="lib-heading">{headings[head]}</h4>}
              <div className="lib-item" onClick={() => onSelect(song)}>
                {onFavorite && (
                  <button className={`lib-fav-btn ${isFavorite(song) ? 'starred' : ''}`} onClick={e => { e.stopPropagation(); onFavorite(song) }} title={t(isFavorite(song) ? 'backing.removeFavorite' : 'backing.addFavorite')}>★</button>
                )}
                <div className="lib-item-info">
                  <bdi className="lib-item-title">{song.title}</bdi>
                  <span className="lib-item-meta">
                    {meta.map((m, k) => <React.Fragment key={k}>{k > 0 && ' · '}<bdi>{m}</bdi></React.Fragment>)}
                    {song.timeSignature !== '4/4' && <> · <bdi className="lib-item-ts">{song.timeSignature}</bdi></>}
                  </span>
                  {song.arrangement?.songTitle && (
                    <span className="lib-song-form" dir={i18n.dir()}>
                      {t('common.bars', { count: song.barCount })} · {t(`backing.styles.${song.genre}`)} · {' '}
                      {[...new Set(song.arrangement.sections.map(s => s.type))].map(type => t(`backing.structure.types.${type}`)).join(' · ')}
                    </span>
                  )}
                </div>
              </div>
            </React.Fragment>
          )
        })}
        {!found.length && <div className="lib-empty">{empty ?? t('backing.noResults')}</div>}
      </div>
    </>
  )
}
