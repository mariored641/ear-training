/**
 * usePhraseTrade — the "trade phrases" practice mode of the backing tracks page.
 * Lives in BackingPlayer (not in the neck panel) so closing the panel does not cut the improviser off.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as SFP from '../../lib/soundfont/SoundFontPlayer.js'
import { usePersistentState } from '../../utils/lastState'
import { chordBeats } from '../../utils/backingState.js'
import { oldChordToSymbol } from '../../utils/chordSymbol.js'
import { PhraseTrader, LEAD_CHANNELS } from '../../lib/phrase-engine/PhraseTrader.js'
import { styleProfile } from '../../lib/phrase-engine/profiles.js'
import { leadPreset } from '../../lib/phrase-engine/voices.js'

const STORE = 'phrase-trade'
const ioFor = punch => ({
  noteOn: (ch, midi, vel) => SFP.noteOn(ch, midi, Math.min(127, Math.round(vel * punch))),
  noteOff: SFP.noteOff,
  bend: SFP.pitchBend,
  bendRange: SFP.setPitchBendRange,
})

export function usePhraseTrade({ genre, category, chords, selectedKey, beatsPerBar, tempo, isPlaying, getTransportPosition }) {
  const [enabled, setEnabled] = useState(false)                 // never restored: a track must not start talking by itself
  const [mode, setMode] = usePersistentState(STORE, 'mode', 'trade')
  const [bars, setBars] = usePersistentState(STORE, 'bars', 2)
  const [level, setLevel] = usePersistentState(STORE, 'level', 2)
  const [mood, setMood] = usePersistentState(STORE, 'mood', 'auto')
  const [volume, setVolume] = usePersistentState(STORE, 'volume', 0.9)
  const [open, setOpen] = useState(false)       // while playing, the settings are folded away
  const [neck, setNeckState] = useState({ area: {}, scale: null, pentatonic: false })
  const [phrase, setPhrase] = useState(null)
  const traderRef = useRef(null)

  const profile = useMemo(() => styleProfile({ id: genre, family: category, tempo }), [genre, category, tempo])
  const settings = useMemo(() => {
    const beats = chordBeats(chords, beatsPerBar)
    return {
    ...profile,
    chords: chords.map((c, i) => ({ symbol: oldChordToSymbol(c), beats: beats[i] })),
    key: selectedKey, beatsPerBar, tempo, voice: 'guitar', mode, bars, level, mood, ...neck,
    }
  }, [profile, chords, selectedKey, beatsPerBar, tempo, mode, bars, level, mood, neck])

  // The neck panel reports where the student is practising.
  const setNeck = useCallback(next => {
    setNeckState(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
  }, [])

  const preset = leadPreset(profile)
  // Have the lead sound downloaded before Play, so the first phrase is not silent on a slow phone.
  useEffect(() => { if (enabled) SFP.prefetchPresets([preset]) }, [enabled, preset.program, preset.bank]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!enabled || !isPlaying) return undefined
    let live = true
    const trader = new PhraseTrader({ getTransportPosition, io: ioFor(preset.punch), onChange: p => live && setPhrase(p) })
    traderRef.current = trader
    trader.set(settings)
    for (const ch of LEAD_CHANNELS) {
      SFP.programChange(ch, preset.program, preset.bank)
      SFP.setChannelVolume(ch, Math.min(1, preset.volume * volume))
    }
    trader.start()
    return () => { live = false; trader.stop(); traderRef.current = null; setPhrase(null) }
    // settings and volume are applied live below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, isPlaying, getTransportPosition, preset.program, preset.bank, preset.punch])
  useEffect(() => { traderRef.current?.set(settings) }, [settings])
  useEffect(() => { for (const ch of LEAD_CHANNELS) SFP.setChannelVolume(ch, Math.min(1, preset.volume * volume)) }, [volume, preset.volume])

  const getView = useCallback(() => traderRef.current?.view() ?? null, [])
  return {
    enabled, setEnabled, mode, setMode, bars, setBars, level, setLevel, mood, setMood, volume, setVolume,
    open, setOpen, setNeck, phrase, getView, active: enabled && isPlaying, preset,
  }
}
