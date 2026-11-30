import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import CellIcon from '../CellIcon';

const SHORT = {
  kick: 'KK', snare: 'SN', hat: 'HH', openHat: 'OH', ride: 'RD', shaker: 'SH',
  cowbell: 'CB', clave: 'CL', clap: 'CP', rim: 'RM', tom: 'T1', floorTom: 'T2',
};
// The three drums of the Explorer tab keep their icons there and here.
export const LANE_ICON_STATE = { kick: 'accent', snare: 'normal', hat: 'soft' };

export const LaneBadge = ({ lane }) => (
  <span className={`dm-badge dm-color-${lane}`} aria-hidden="true">
    {LANE_ICON_STATE[lane] ? <CellIcon state={LANE_ICON_STATE[lane]} /> : SHORT[lane]}
  </span>
);

export const Segmented = ({ label, value, options, onChange, className = '' }) => (
  <div className={`dm-segmented ${className}`} role="group" aria-label={label}>
    {options.map(([id, text, title]) => (
      <button
        type="button"
        key={id}
        className={value === id ? 'active' : ''}
        aria-pressed={value === id}
        title={title}
        onClick={() => onChange(id)}
      >
        {text}
      </button>
    ))}
  </div>
);

export const Stepper = ({ label, value, min, max, step = 1, onChange, decrease, increase }) => (
  <span className="dm-stepper" role="group" aria-label={label}>
    <button type="button" aria-label={decrease} disabled={value <= min}
      onClick={() => onChange(Math.max(min, value - step))}>−</button>
    <output>{value}</output>
    <button type="button" aria-label={increase} disabled={value >= max}
      onClick={() => onChange(Math.min(max, value + step))}>+</button>
  </span>
);

/** Menu anchored to the clicked element; a bottom sheet on phones (CSS). */
export function Popover({ anchor, title, closeLabel, onClose, children }) {
  const ref = useRef(null);
  const [position, setPosition] = useState(null);

  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const { offsetWidth: width, offsetHeight: height } = box;
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8));
    let top = anchor.bottom + 6;
    if (top + height > window.innerHeight - 8) top = anchor.top - height - 6;
    top = Math.max(8, Math.min(top, window.innerHeight - height - 8));
    if (!position || position.left !== left || position.top !== top) setPosition({ left, top });
  });

  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Only after it is placed: a hidden element cannot take focus.
  const placed = Boolean(position);
  useEffect(() => { if (placed) ref.current?.focus(); }, [placed]);

  return createPortal(
    // Close on click, not pointerdown, so the dismissing tap never reaches a cell below.
    // A touch long-press also raises contextmenu on this layer: ignore it.
    <div
      className="dm-popover-layer"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      onContextMenu={e => e.preventDefault()}
    >
      <div
        ref={ref}
        className="dm-popover"
        role="dialog"
        aria-label={title}
        tabIndex={-1}
        style={position ?? { left: 0, top: 0, visibility: 'hidden' }}
        onContextMenu={e => e.stopPropagation()}
      >
        <header>
          <strong>{title}</strong>
          <button type="button" className="dm-close" aria-label={closeLabel} onClick={onClose}>✕</button>
        </header>
        {children}
      </div>
    </div>,
    document.body
  );
}
