import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { BackingPlayer } from './BackingPlayer.jsx'
import { LabBar, useLabLayout } from './LayoutLab.jsx'
import './BackingTracksPage.css'

const BackingTracksPage = () => {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const [headerSlot, setHeaderSlot] = useState(null) // the player renders its style selector here

  const lab = useLabLayout()

  // Add Aurora body class while this page is mounted
  useEffect(() => {
    document.body.classList.add('backing-page-active')
    return () => document.body.classList.remove('backing-page-active')
  }, [])

  return (
    <div className="backing-tracks-page">
      {/* Aurora background (blobs + star field) */}
      <div className="aurora" aria-hidden="true">
        <div className="blob blob-1" />
        <div className="blob blob-2" />
        <div className="blob blob-3" />
      </div>
      <div className="stars" aria-hidden="true" />

      <LabBar lab={lab} />
      <header className="bt-header">
        <button className="bt-back-btn" onClick={() => navigate('/')} aria-label={t('common.backHome')}>←</button>
        <h1 className="bt-title">{t('backing.title')}</h1>
        <div className="bt-header-slot" ref={setHeaderSlot} />
      </header>
      <main className="bt-main">
        <BackingPlayer headerSlot={headerSlot} layout={lab.layout} />
      </main>
    </div>
  )
}

export default BackingTracksPage
