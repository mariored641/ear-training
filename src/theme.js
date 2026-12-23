import { useSyncExternalStore } from 'react'

/** Light maple / dark walnut. The attribute is set before first paint by the script in index.html. */
export const THEME_STORAGE_KEY = 'ear-training:theme'
const listeners = new Set()

export const getTheme = () => (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')

export function setTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark'
  document.documentElement.dataset.theme = next
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', next === 'light' ? '#dfb67c' : '#6b2c1a')
  try { localStorage.setItem(THEME_STORAGE_KEY, next) } catch { /* private mode: the choice lasts for this visit */ }
  listeners.forEach(fn => fn())
}

const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn) }
export const useTheme = () => useSyncExternalStore(subscribe, getTheme, () => 'dark')
