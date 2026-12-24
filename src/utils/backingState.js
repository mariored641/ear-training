// Keep complete chord objects (including half-bar durations, slash bass and extensions).
export function validProgression(chords) {
  return Array.isArray(chords) && chords.length > 0 && chords.every(chord =>
    chord && typeof chord === 'object' && /^[A-G](?:#|b)?$/.test(chord.root)
    && typeof chord.quality === 'string'
    && (chord.extensions === undefined || (Array.isArray(chord.extensions) && chord.extensions.every(ext => typeof ext === 'string')))
    && (chord.beats === undefined || (Number.isFinite(chord.beats) && chord.beats > 0))
  );
}

/**
 * How long every chord lasts, so that each bar on the screen is exactly one bar for the band. Half-bar chords are written
 * as two beats in every meter: in three the second one gets what is left (2 + 1), and a bar that ends early is filled.
 */
export function chordBeats(chords, beatsPerBar = 4) {
  let used = 0;
  const beats = chords.map(chord => {
    const written = chord?.beats > 0 ? chord.beats : beatsPerBar;
    const length = written > beatsPerBar ? written : Math.min(written, beatsPerBar - used);
    used = (used + length) % beatsPerBar;
    return length;
  });
  if (used) beats[beats.length - 1] += beatsPerBar - used;
  return beats;
}

export function progressionBarCount(chords, beatsPerBar = 4) {
  return Math.max(1, Math.round(chordBeats(chords, beatsPerBar).reduce((sum, beats) => sum + beats, 0) / beatsPerBar));
}
