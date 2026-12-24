import React from 'react'
import { useTranslation } from 'react-i18next'
import { countings } from '../../lib/count-engine/counting.js'
import { asMeter, meterId, meterName, parseMeter } from '../../lib/meter.js'
import './MeterPicker.css'

const QUARTERS = ['3/4', '4/4', '5/4', '6/4', '7/4']
const EIGHTHS = ['5/8', '6/8', '7/8', '8/8', '9/8', '10/8', '11/8', '12/8', '13/8']

/** The ways to count a meter, the usual one first. A long bar has dozens: the plainest are enough. */
function countsOf(meter) {
  const usual = parseMeter(meterName(meter)).groups.join('+')
  const all = [usual, ...countings(meter.beats).map(c => c.count)]
  if (!all.includes(meter.groups.join('+'))) all.push(meter.groups.join('+'))
  return [...new Set(all)].slice(0, 9)
}

/** The meter of the track, and how its bar is counted: 7/8 as 4+3 or as 2+2+3 are two different grooves. */
export function MeterPicker({ meter, onMeter }) {
  const { t, i18n } = useTranslation()
  const now = asMeter(meter)
  const name = meterName(now)
  const counts = now.beats > 4 ? countsOf(now) : []
  const row = list => (
    <div className="mp-row" dir="ltr">
      {list.map(m => (
        <button key={m} type="button" className={m === name ? 'active' : ''} aria-pressed={m === name} data-testid={`meter-${m}`} onClick={() => onMeter(meterId(parseMeter(m)))}>{m}</button>
      ))}
    </div>
  )
  return (
    <div className="mp" dir={i18n.dir()}>
      {row(QUARTERS)}
      {row(EIGHTHS)}
      {counts.length > 1 && (
        <>
          <h3>{t('backing.meter.count')}</h3>
          <div className="mp-row mp-counts" dir="ltr">
            {counts.map(c => (
              <button key={c} type="button" className={c === now.groups.join('+') ? 'active' : ''} aria-pressed={c === now.groups.join('+')} data-testid={`count-${c}`} onClick={() => onMeter(`${c}/${now.denom}`)}>{c}</button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
