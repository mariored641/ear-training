import React, { useEffect, useState } from 'react'
import { SHELL_IDS } from './PlayerShells.jsx'

/**
 * Temporary: compare the player layouts in the real app, also while the band plays.
 * Open /backing-tracks?lab once and the bar stays on this device until it is closed.
 * When a layout is chosen: make it the default in BackingTracksPage and delete this file.
 */
const KEY = 'ear-training:layout-lab'
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {} } catch { return {} } }

export function useLabLayout() {
  const [state, setState] = useState(() => {
    const query = new URLSearchParams(window.location.search)
    const saved = read()
    const asked = query.get('layout')
    return { on: saved.on || query.has('lab') || Boolean(asked), layout: asked ?? saved.layout ?? 'stage' }
  })
  const layout = state.on && SHELL_IDS.includes(state.layout) ? state.layout : null
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* private mode */ } }, [state])
  useEffect(() => {
    document.body.classList.toggle('lab-on', state.on)
    document.body.classList.toggle('ps-active', Boolean(layout))
    return () => document.body.classList.remove('lab-on', 'ps-active')
  }, [state.on, layout])
  return { on: state.on, layout, pick: id => setState({ on: true, layout: id }), close: () => setState({ on: false, layout: null }) }
}

const NAMES = [['timeline', 'ציר זמן'], ['stage', '1 במה'], ['drawer', '2 מגירה'], ['touch', '3 נגיעה']]

export function LabBar({ lab }) {
  if (!lab.on) return null
  return (
    <div className="lab-bar" data-testid="lab-bar">
      {NAMES.map(([id, name]) => (
        <button key={id} type="button" className={(lab.layout ?? 'timeline') === id ? 'active' : ''} onClick={() => lab.pick(id)}>{name}</button>
      ))}
      <button type="button" aria-label="close" onClick={lab.close}>×</button>
    </div>
  )
}
