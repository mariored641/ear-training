// Pure logic of the drum machine tab. No React, no audio.
//
// pattern = { denom, swing, lanes: [{ id, vol, mute, solo, nudge }], beats: [beat] }
// beat    = { u, d, hits: { [laneId]: cell[] } }
//   u    length of the beat in denominator units (3 in a "3" group of x/8)
//   d    how many steps the beat is divided into
//   hits a lane whose array length differs from d has its own subdivision (polyrhythm)
// cell    = 0 | { v: 1 ghost | 2 normal | 3 accent, r: ratchet count }

export const LANE_ORDER = [
  'ride', 'openHat', 'hat', 'shaker', 'cowbell', 'clave',
  'clap', 'rim', 'snare', 'tom', 'floorTom', 'kick',
];
export const DEFAULT_LANES = ['hat', 'snare', 'kick'];
export const DENOMS = [2, 4, 8, 16];
export const MAX_BEATS = 48;
export const MAX_UNITS = 128;
export const MAX_BEAT_UNITS = 16;
export const MAX_DIVISION = 32;
export const MAX_RATCHET = 8;
export const VEL = { ghost: 1, normal: 2, accent: 3 };
export const TEMPO_UNITS = { half: 2, dottedQuarter: 1.5, quarter: 1, eighth: 0.5, sixteenth: 0.25 };

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const int = (value, min, max, fallback) =>
  Number.isFinite(Number(value)) ? clamp(Math.round(Number(value)), min, max) : fallback;
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const zeros = n => Array(n).fill(0);

export const hit = (v = VEL.normal, r = 1) => ({ v, r });

export const createLane = id => ({ id, vol: 0.8, mute: false, solo: false, nudge: 0 });

export const createBeat = (u = 1, d = u, hits = {}) => ({ u, d, hits });

export const laneCells = (beat, laneId) => beat.hits[laneId] ?? zeros(beat.d);

export const beatQuarters = (beat, denom) => (beat.u * 4) / denom;

export const totalUnits = pattern => pattern.beats.reduce((sum, beat) => sum + beat.u, 0);

export const meterText = pattern => `${pattern.beats.map(beat => beat.u).join('+')}/${pattern.denom}`;

// ---------------------------------------------------------------- meter input

function runs(...parts) {
  return parts.flatMap(([size, times]) => Array(Math.max(0, times)).fill(size));
}

/** Common ways to group n units. The first one is the default. */
export function suggestGroupings(n, denom = 8) {
  if (!Number.isInteger(n) || n < 1 || n > MAX_UNITS) return [];
  const list = [];
  if (denom <= 4) {
    list.push(runs([1, n]));
  } else if (n <= 3) {
    list.push([n], runs([1, n]));
  } else {
    const q = Math.floor(n / 3);
    const r = n % 3;
    const threes = r === 0 ? runs([3, q]) : r === 2 ? runs([3, q], [2, 1]) : runs([3, q - 1], [2, 2]);
    const twos = n % 2 ? runs([2, (n - 3) / 2], [3, 1]) : runs([2, n / 2]);
    if (denom === 16) {
      const f = Math.floor(n / 4);
      const rest = n % 4;
      list.push(rest === 1 ? [...runs([4, f - 1]), 3, 2] : [...runs([4, f]), ...(rest ? [rest] : [])]);
    }
    list.push(threes, twos, [...twos].reverse(), [...threes].reverse());
  }
  const seen = new Set();
  return list.filter(groups => {
    const key = groups.join('+');
    if (seen.has(key) || groups.length > MAX_BEATS || !groups.length) return false;
    seen.add(key);
    return true;
  });
}

/** Accepts "27/8", "27\8", "3+3+2/8", "(2+2+3)/16", "2+2+3". */
export function parseMeter(text, fallbackDenom = 8) {
  const match = String(text ?? '').replace(/[\s()]/g, '').match(/^(\d+(?:\+\d+)*)(?:[/\\](\d+))?$/);
  if (!match) return null;
  const denom = match[2] ? Number(match[2]) : fallbackDenom;
  if (!DENOMS.includes(denom)) return null;
  let groups = match[1].split('+').map(Number);
  const total = groups.reduce((a, b) => a + b, 0);
  if (total < 1 || total > MAX_UNITS || groups.some(g => g < 1)) return null;
  const explicit = groups.length > 1;
  if (!explicit) groups = suggestGroupings(total, denom)[0] ?? [];
  if (!groups.length || groups.length > MAX_BEATS || groups.some(g => g > MAX_BEAT_UNITS)) return null;
  return { groups, denom, total, explicit };
}

/** Default steps per unit: quarters play eighths, everything else one step per unit. */
export const defaultDivision = (u, denom) => clamp(denom <= 4 ? u * (denom === 2 ? 4 : 2) : u, 1, MAX_DIVISION);

/** Hat on every step, kick and snare alternating on the group starts. */
export function autoGroove(groups, denom, laneIds = DEFAULT_LANES) {
  return {
    denom,
    swing: 50,
    lanes: laneIds.map(createLane),
    beats: groups.map((u, index) => {
      const d = defaultDivision(u, denom);
      const hits = {};
      if (laneIds.includes('hat')) {
        hits.hat = zeros(d).map((_, step) => hit(step === 0 ? VEL.accent : VEL.normal));
      }
      const drum = index % 2 ? 'snare' : 'kick';
      if (laneIds.includes(drum)) {
        hits[drum] = zeros(d);
        hits[drum][0] = hit(index === 0 ? VEL.accent : VEL.normal);
      }
      return createBeat(u, d, hits);
    }),
  };
}

// ---------------------------------------------------------------- editing

/** Keep every hit at the nearest musical position when the step count changes. */
export function resample(cells, n) {
  const out = zeros(n);
  cells.forEach((cell, i) => {
    if (!cell) return;
    const j = Math.min(n - 1, Math.round((i * n) / cells.length));
    if (!out[j] || out[j].v < cell.v) out[j] = cell;
  });
  return out;
}

const mapBeat = (pattern, index, change) => ({
  ...pattern,
  beats: pattern.beats.map((beat, i) => (i === index ? change(beat) : beat)),
});

const mapHits = (beat, change) =>
  Object.fromEntries(Object.entries(beat.hits).map(([id, cells]) => [id, change(cells, id)]));

export function setCell(pattern, bi, laneId, step, cell) {
  return mapBeat(pattern, bi, beat => {
    const cells = [...laneCells(beat, laneId)];
    cells[step] = cell;
    return { ...beat, hits: { ...beat.hits, [laneId]: cells } };
  });
}

export function toggleCell(pattern, bi, laneId, step, velocity) {
  const current = laneCells(pattern.beats[bi], laneId)[step];
  const next = current && current.v === velocity ? 0 : hit(velocity, current ? current.r : 1);
  return setCell(pattern, bi, laneId, step, next);
}

/** Divide a whole beat (all lanes) into n steps. */
export function divideBeat(pattern, bi, n) {
  const d = int(n, 1, MAX_DIVISION, pattern.beats[bi].d);
  return mapBeat(pattern, bi, beat => ({ ...beat, d, hits: mapHits(beat, cells => resample(cells, d)) }));
}

/** Give one lane its own subdivision inside a beat. */
export function divideLane(pattern, bi, laneId, n) {
  return mapBeat(pattern, bi, beat => {
    const size = int(n, 1, MAX_DIVISION, beat.d);
    return { ...beat, hits: { ...beat.hits, [laneId]: resample(laneCells(beat, laneId), size) } };
  });
}

export function allSubdivisions(pattern, perUnit) {
  return pattern.beats.reduce((next, beat, i) => divideBeat(next, i, Math.min(MAX_DIVISION, beat.u * perUnit)), pattern);
}

/** Change a beat's length. Hits stay on their units; new units arrive empty. */
export function setBeatUnits(pattern, bi, units) {
  const beat = pattern.beats[bi];
  const u = int(units, 1, MAX_BEAT_UNITS, beat.u);
  if (u === beat.u || totalUnits(pattern) - beat.u + u > MAX_UNITS) return pattern;
  const scale = length => {
    const next = (length * u) / beat.u;
    return Number.isInteger(next) && next >= 1 && next <= MAX_DIVISION ? next : null;
  };
  const d = scale(beat.d) ?? beat.d;
  const hits = mapHits(beat, cells => {
    const length = scale(cells.length);
    if (length === null) return resample(cells, cells.length);
    return zeros(length).map((_, i) => cells[i] ?? 0);
  });
  return mapBeat(pattern, bi, () => ({ u, d, hits }));
}

/** Join a beat with the next one, keeping every hit exactly where it sounds. */
export function mergeBeats(pattern, bi) {
  const a = pattern.beats[bi];
  const b = pattern.beats[bi + 1];
  if (!b || a.u + b.u > MAX_BEAT_UNITS) return pattern;
  const u = a.u + b.u;
  const join = (left, right) => {
    // Largest step that both halves are a whole number of.
    const num = gcd(a.u * right.length, b.u * left.length);
    const den = left.length * right.length;
    const length = (u * den) / num;
    if (Number.isInteger(length) && length <= MAX_DIVISION) {
      const out = zeros(length);
      left.forEach((cell, i) => { out[(i * a.u * den) / left.length / num] = cell; });
      right.forEach((cell, i) => { out[((a.u + (i * b.u) / right.length) * den) / num] = cell; });
      return out;
    }
    const size = Math.min(MAX_DIVISION, u);
    const out = zeros(size);
    const place = (cell, at) => { if (cell) out[Math.min(size - 1, Math.round((at / u) * size))] = cell; };
    left.forEach((cell, i) => place(cell, (i * a.u) / left.length));
    right.forEach((cell, i) => place(cell, a.u + (i * b.u) / right.length));
    return out;
  };
  const ids = new Set([...Object.keys(a.hits), ...Object.keys(b.hits)]);
  const hits = Object.fromEntries([...ids].map(id => [id, join(laneCells(a, id), laneCells(b, id))]));
  const d = join(zeros(a.d), zeros(b.d)).length;
  return {
    ...pattern,
    beats: [...pattern.beats.slice(0, bi), { u, d, hits }, ...pattern.beats.slice(bi + 2)],
  };
}

export function insertBeat(pattern, index, beat) {
  if (pattern.beats.length >= MAX_BEATS || totalUnits(pattern) + beat.u > MAX_UNITS) return pattern;
  const beats = [...pattern.beats];
  beats.splice(index, 0, { ...beat, hits: mapHits(beat, cells => [...cells]) });
  return { ...pattern, beats };
}

export function removeBeat(pattern, bi) {
  if (pattern.beats.length <= 1) return pattern;
  return { ...pattern, beats: pattern.beats.filter((_, i) => i !== bi) };
}

export function moveBeat(pattern, bi, offset) {
  const to = bi + offset;
  if (to < 0 || to >= pattern.beats.length) return pattern;
  const beats = [...pattern.beats];
  [beats[bi], beats[to]] = [beats[to], beats[bi]];
  return { ...pattern, beats };
}

export function addLane(pattern, id) {
  if (!LANE_ORDER.includes(id) || pattern.lanes.some(lane => lane.id === id)) return pattern;
  const lanes = [...pattern.lanes, createLane(id)]
    .sort((a, b) => LANE_ORDER.indexOf(a.id) - LANE_ORDER.indexOf(b.id));
  return { ...pattern, lanes };
}

export function removeLane(pattern, id) {
  if (pattern.lanes.length <= 1) return pattern;
  return {
    ...pattern,
    lanes: pattern.lanes.filter(lane => lane.id !== id),
    beats: pattern.beats.map(beat => {
      const { [id]: dropped, ...hits } = beat.hits;
      return { ...beat, hits };
    }),
  };
}

export const updateLane = (pattern, id, patch) => ({
  ...pattern,
  lanes: pattern.lanes.map(lane => (lane.id === id ? { ...lane, ...patch } : lane)),
});

// One lane across the whole cycle, as a flat list of steps.
const flatten = (pattern, id) => pattern.beats.flatMap(beat => laneCells(beat, id));

function unflatten(pattern, id, flat) {
  let at = 0;
  return {
    ...pattern,
    beats: pattern.beats.map(beat => {
      const length = laneCells(beat, id).length;
      const cells = flat.slice(at, at + length);
      at += length;
      return { ...beat, hits: { ...beat.hits, [id]: cells } };
    }),
  };
}

export const laneStepCount = (pattern, id) => flatten(pattern, id).length;

/** k hits spread as evenly as possible over n steps, first one on step 0. */
export const euclid = (k, n) => Array.from({ length: n }, (_, i) => (i * k) % n < k);

export function euclidLane(pattern, id, k) {
  const n = laneStepCount(pattern, id);
  const hits = euclid(clamp(k, 0, n), n);
  return unflatten(pattern, id, hits.map(on => (on ? hit() : 0)));
}

export function rotateLane(pattern, id, offset) {
  const flat = flatten(pattern, id);
  const n = flat.length;
  return unflatten(pattern, id, flat.map((_, i) => flat[(((i - offset) % n) + n) % n]));
}

/** mode: 'all' steps, 'beats' (group starts) or 'clear'. */
export function fillLane(pattern, id, mode) {
  return {
    ...pattern,
    beats: pattern.beats.map(beat => {
      const cells = laneCells(beat, id).map((_, i) => {
        if (mode === 'clear') return 0;
        if (mode === 'all') return hit(i === 0 ? VEL.accent : VEL.normal);
        return i === 0 ? hit() : 0;
      });
      return { ...beat, hits: { ...beat.hits, [id]: cells } };
    }),
  };
}

export const clearHits = pattern => ({ ...pattern, beats: pattern.beats.map(beat => ({ ...beat, hits: {} })) });

// ---------------------------------------------------------------- playback

/** Time-stamped events for the scheduler, in "tempo beats" (what the BPM counts). */
export function buildEvents(pattern, tempoUnit = 'quarter') {
  const unit = TEMPO_UNITS[tempoUnit] ?? 1;
  const swing = clamp(pattern.swing ?? 50, 50, 75) / 100;
  const events = [];
  const beats = [];
  let position = 0;
  pattern.beats.forEach((beat, bi) => {
    const duration = beatQuarters(beat, pattern.denom) / unit;
    pattern.lanes.forEach(({ id }) => {
      const cells = laneCells(beat, id);
      const step = duration / cells.length;
      const swings = cells.length % 2 === 0 && swing > 0.5;
      cells.forEach((cell, i) => {
        if (!cell) return;
        let start = position + i * step;
        let length = step;
        if (swings) {
          if (i % 2) start = position + (i - 1) * step + 2 * step * swing;
          length = 2 * step * (i % 2 ? 1 - swing : swing);
        }
        for (let r = 0; r < cell.r; r++) {
          events.push({ beat: start + (r * length) / cell.r, state: id, vel: cell.v });
        }
      });
    });
    // Guide click: 3 = downbeat, 2 = group start, 1 = every unit.
    for (let n = 0; n < beat.u; n++) {
      events.push({ beat: position + (n * duration) / beat.u, state: 'guide', level: n ? 1 : bi ? 2 : 3 });
    }
    beats.push({ start: position, duration });
    position += duration;
  });
  return { length: position, events, beats };
}

/** Keys "beat:lane:step" of the steps sounding at `position`. */
export function activeSteps(pattern, built, position) {
  if (!built.length || position < 0) return [];
  const phase = position % built.length;
  const bi = built.beats.findIndex(b => phase >= b.start - 1e-9 && phase < b.start + b.duration - 1e-9);
  if (bi < 0) return [];
  const into = (phase - built.beats[bi].start) / built.beats[bi].duration;
  return pattern.lanes.map(({ id }) => {
    const length = laneCells(pattern.beats[bi], id).length;
    return `${bi}:${id}:${Math.min(length - 1, Math.floor(into * length + 1e-9))}`;
  });
}

// ---------------------------------------------------------------- counting

const KONNAKOL = {
  1: ['ta'],
  2: ['ta', 'ka'],
  3: ['ta', 'ki', 'ta'],
  4: ['ta', 'ka', 'di', 'mi'],
  5: ['ta', 'ka', 'ta', 'ki', 'ta'],
  6: ['ta', 'ka', 'di', 'mi', 'ta', 'ka'],
  7: ['ta', 'ka', 'di', 'mi', 'ta', 'ki', 'ta'],
  8: ['ta', 'ka', 'di', 'mi', 'ta', 'ka', 'ju', 'no'],
  9: ['ta', 'ka', 'di', 'mi', 'ta', 'ka', 'ta', 'ki', 'ta'],
};

export function countLabels(n, mode) {
  if (mode === 'konnakol') {
    const out = [];
    // Longer divisions are chains of fours, closed with whatever is left.
    let left = n;
    while (left > 9) { out.push(...KONNAKOL[4]); left -= 4; }
    return [...out, ...KONNAKOL[left]];
  }
  return Array.from({ length: n }, (_, i) => String(i + 1));
}

// ---------------------------------------------------------------- validation

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Rebuild a stored or imported pattern; returns null if it is unusable. */
export function sanitizePattern(raw) {
  if (!isObject(raw) || !Array.isArray(raw.beats) || !Array.isArray(raw.lanes)) return null;
  const denom = DENOMS.includes(raw.denom) ? raw.denom : 4;
  const lanes = LANE_ORDER.flatMap(id => {
    const lane = raw.lanes.find(item => item?.id === id);
    if (!lane) return [];
    return [{
      id,
      vol: Number.isFinite(lane.vol) ? clamp(lane.vol, 0, 1) : 0.8,
      mute: lane.mute === true,
      solo: lane.solo === true,
      nudge: int(lane.nudge, -40, 60, 0),
    }];
  });
  let units = 0;
  const beats = raw.beats.slice(0, MAX_BEATS).flatMap(beat => {
    if (!isObject(beat)) return [];
    const u = int(beat.u, 1, MAX_BEAT_UNITS, 1);
    if (units + u > MAX_UNITS) return [];
    units += u;
    const d = int(beat.d, 1, MAX_DIVISION, u);
    const hits = {};
    lanes.forEach(({ id }) => {
      const cells = beat.hits?.[id];
      if (!Array.isArray(cells) || !cells.length || cells.length > MAX_DIVISION) return;
      hits[id] = cells.map(cell => (isObject(cell)
        ? hit(int(cell.v, 1, 3, 2), int(cell.r, 1, MAX_RATCHET, 1))
        : 0));
    });
    return [{ u, d, hits }];
  });
  if (!beats.length || !lanes.length) return null;
  return { denom, swing: int(raw.swing, 50, 75, 50), lanes, beats };
}
