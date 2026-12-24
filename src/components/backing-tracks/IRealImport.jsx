import React, { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

const MAX_FILE = 25 * 1024 * 1024

/**
 * Brings songs from iReal Pro: the file it exports, or a link that was copied. The reading happens here on the
 * device and nothing is sent. `onSongs({ name, songs })` keeps them.
 */
export function IRealImport({ onSongs, onClose }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [message, setMessage] = useState(null)       // { error, text }
  const [busy, setBusy] = useState(false)
  const file = useRef(null)

  const read = async source => {
    setBusy(true)
    setMessage(null)
    try {
      const { parseIReal } = await import('../../lib/charts/ireal.js')
      const { name, songs, failed } = parseIReal(source)
      if (!songs.length) { setMessage({ error: true, text: t('backing.ireal.nothing') }); return }
      await onSongs({ name, songs })
      setText('')
      setMessage({ text: [t('backing.ireal.done', { count: songs.length }), failed.length ? t('backing.ireal.failed', { count: failed.length }) : ''].filter(Boolean).join(' ') })
    } catch (err) {
      console.warn('[ireal import]', err)
      setMessage({ error: true, text: t('backing.ireal.error') })
    } finally { setBusy(false) }
  }
  const onFile = async e => {
    const picked = e.target.files?.[0]
    e.target.value = ''
    if (!picked) return
    if (picked.size > MAX_FILE) { setMessage({ error: true, text: t('backing.ireal.nothing') }); return }
    read(await picked.text())
  }

  return (
    <div className="ireal-import" data-testid="ireal-import">
      <div className="ireal-row">
        <button type="button" className="my-prog-confirm-btn" disabled={busy} onClick={() => file.current.click()} data-testid="ireal-file">{t('backing.ireal.file')}</button>
        <input ref={file} type="file" accept=".html,.htm,.txt,text/html,text/plain" hidden onChange={onFile} />
        <input
          type="text"
          className="my-prog-save-input"
          dir="ltr"
          placeholder={t('backing.ireal.paste')}
          aria-label={t('backing.ireal.paste')}
          value={text}
          onChange={e => { setText(e.target.value); if (/ireal(b|book):\/\/.{20}/i.test(e.target.value)) read(e.target.value) }}
        />
        <button type="button" className="my-prog-cancel-btn" onClick={onClose}>{t('common.close')}</button>
      </div>
      {message ? <p className={message.error ? 'ireal-error' : 'ireal-ok'} role="status">{message.text}</p> : <p>{t('backing.ireal.how')}</p>}
    </div>
  )
}
