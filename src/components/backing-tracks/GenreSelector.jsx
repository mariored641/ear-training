import React, { useState, useRef, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { pickerCatalog } from './useBackingTrackEngine'
import { GENRE_ICON_MAP } from '../icons/AppIcons'

export function GenreSelector({ genre, onGenreChange }) {
  const { t } = useTranslation()
  const [openCategory, setOpenCategory] = useState(null)
  const containerRef = useRef(null)

  // Close dropdown on outside click
  useEffect(() => {
    function handle(e) {
      if (!containerRef.current?.contains(e.target)) setOpenCategory(null)
    }
    document.addEventListener('mousedown', handle)
    return () => document.removeEventListener('mousedown', handle)
  }, [])

  const catalog = pickerCatalog()
  const activeCategory = catalog.find(c => c.subtypes.some(s => s.id === genre))?.category

  return (
    <div className="genre-selector" ref={containerRef}>
      {catalog.map(cat => {
        const isCatActive = activeCategory === cat.category
        const isOpen      = openCategory === cat.category
        const activeSub   = cat.subtypes.find(s => s.id === genre) ?? cat.subtypes[0]
        const shownLabel  = t(`backing.styles.${isCatActive ? activeSub.id : cat.subtypes[0].id}`, {
          defaultValue: isCatActive ? activeSub.label : cat.subtypes[0].label
        })

        return (
          <div key={cat.category} className="genre-item">
            <div className={`genre-btn ${isCatActive ? 'active' : ''}`}>

              {/* Main area: select category (first sub-style) */}
              <button
                className="genre-btn-main"
                onClick={() => {
                  if (!isCatActive) onGenreChange(cat.subtypes[0].id)
                  setOpenCategory(null)
                }}
              >
                <span className="genre-icon">
                  {(() => { const I = GENRE_ICON_MAP[cat.category]; return I ? <I /> : cat.icon })()}
                </span>
                <div className="genre-text">
                  <span className="genre-label">{t(`backing.genreCategories.${cat.category}`, { defaultValue: cat.label })}</span>
                  <span className="genre-sub">{shownLabel}</span>
                </div>
              </button>

              {/* Chevron: open sub-style dropdown */}
              <button
                className={`genre-chevron ${isOpen ? 'open' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setOpenCategory(isOpen ? null : cat.category)
                }}
                title={t('backing.selectStyle')}
              >
                ▾
              </button>
            </div>

            {/* Dropdown */}
            {isOpen && (
              <div className="genre-dropdown">
                {cat.subtypes.map((sub, index) => (
                  <React.Fragment key={sub.id}>
                    {sub.consolidated && !cat.subtypes[index - 1]?.consolidated && (
                      <div className="genre-dropdown-group">{t('backing.consolidatedGroup')}</div>
                    )}
                    <button
                      className={`genre-dropdown-item ${genre === sub.id ? 'active' : ''}`}
                      onClick={() => {
                        onGenreChange(sub.id)
                        setOpenCategory(null)
                      }}
                    >
                      <span className="genre-dropdown-label">{t(`backing.styles.${sub.id}`, { defaultValue: sub.label })}</span>
                      {sub.bpm && <span className="genre-dropdown-bpm">{sub.bpm}</span>}
                    </button>
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
