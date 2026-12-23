/**
 * SoundFontRegistry.js
 * רשימת ספריות ה-SoundFont הזמינות.
 *
 * ברירת המחדל היא custom-soundfont-v1/packs. תוסף Vite בונה כתובת ומפתח מטמון לפי התוכן.
 * ── ספריית הייחוס: JJazzLab "packs" ──────────────────────────────────────────
 * במקום קובץ SF2 אחד של 356MB, כל כלי (preset) הוא קובץ SF3 קטן ודחוס
 * (Ogg Vorbis) ב-public/soundfonts/packs-v1/, ונטען רק כשצריך אותו.
 * ג'אז טיפוסי = ~10MB בהורדה ראשונה, ואחר כך הכל מה-IndexedDB.
 * נבנה ע"י: node scripts/build-soundfont-packs.mjs <JJazzLab-SoundFont.sf2>
 * אפשר להפנות למקור אחר (CDN) עם VITE_SF_PACKS_URL.
 *
 * ── ספריות SF2 מלאות ───────────────────────────────────────────────────────
 * רק לדשבורד ההשוואה הנסתר /test/sf2-lab. URLs נקראים מ-import.meta.env.
 * ספרייה בלי URL תוצג כ-"URL not configured".
 */

export const PACKS_VERSION = 'packs-v1'
const customRevision = import.meta.env.VITE_CUSTOM_SF_REVISION

const JJAZZLAB_FULL_SF2 = '/soundfonts/JJazzLab-SoundFont.sf2'

export const SOUNDFONT_LIBRARIES = [
  {
    id: 'custom-v1',
    type: 'packs',
    name: 'Custom SoundFont v1',
    size: '~5MB per style, on demand',
    baseUrl: `/soundfonts/custom-v1/${customRevision}`,
    cacheKey: `sf3-custom-v1-${customRevision}`,
    notes: 'ברירת המחדל של האפליקציה · כלים מקוריים, רק מהקלטות CC0 ומסינתזה שלנו, בטעינה לפי צורך.',
    // The packs are mixed with headroom for the master bus (masterBus.js), in a wide, short room.
    master: true,
    reverb: { room: 0.5, damp: 0.35, width: 1.0, level: 0.3 },
    powerChords: true,          // overdrive and distortion hold whole power chords (powerChords.js)
    pedalSteel: true,           // sliding notes on keys 0-39 and 96-127 of program 107 (pedalSteel.js)
    handPercussion: true,       // the Latin kit has conga and bongo strokes on keys 88-105 (latinKit.js)
  },
  {
    id: 'jjazzlab',
    type: 'packs',
    name: 'JJazzLab (SF3 packs)',
    size: '~3MB per instrument, on demand',
    baseUrl: (import.meta.env.VITE_SF_PACKS_URL || `/soundfonts/${PACKS_VERSION}`).replace(/\/$/, ''),
    cacheKey: `sf3-jjazzlab-${PACKS_VERSION}`,
    notes: 'ספריית הייחוס הקודמת · JJazzLab דחוס, נטען לפי כלי.',
  },
  {
    id: 'jjazzlab-full',
    name: 'JJazzLab (full SF2)',
    size: '~356MB',
    url: import.meta.env.VITE_SF2_URL_JJAZZLAB || JJAZZLAB_FULL_SF2,
    fallbackUrl: JJAZZLAB_FULL_SF2,
    cacheKey: 'sf2-jjazzlab-full-v1',
    notes: 'המקור הלא-דחוס (להשוואת A/B בלבד — כבד מאוד).',
  },
  {
    id: 'fluidr3',
    name: 'FluidR3 GM',
    size: '~141MB',
    url: import.meta.env.VITE_SF2_URL_FLUIDR3 || '',
    cacheKey: 'sf2-fluidr3-full-v2',
    notes: 'הסטנדרט החינמי של עולם ה-MIDI. GM מלא, מאוזן.',
  },
  {
    id: 'generaluser',
    name: 'GeneralUser GS',
    size: '~32MB',
    url: import.meta.env.VITE_SF2_URL_GENERALUSER || '',
    cacheKey: 'sf2-generaluser-v1',
    notes: 'קומפקטי ומלוטש. יחס איכות/גודל מצוין.',
  },
  {
    id: 'arachno',
    name: 'Antares GM',
    size: '~46MB',
    url: import.meta.env.VITE_SF2_URL_ARACHNO || '',
    cacheKey: 'sf2-antares-v2',
    notes: 'GM כללי באיכות גבוהה, פסנתרים ומיתרים בולטים.',
  },
]

export const DEFAULT_LIBRARY_ID = 'custom-v1'

/** IndexedDB keys of retired caches — deleted on startup to free users' disk space */
export const LEGACY_CACHE_KEYS = ['sf2-jjazzlab-v1']

/** Is this cached pack from an earlier revision of the library that `cacheKey` belongs to? */
export function isStalePackKey(key, cacheKey) {
  const family = cacheKey.slice(0, cacheKey.lastIndexOf('-') + 1)
  return typeof key === 'string' && key.startsWith(family) && !key.startsWith(`${cacheKey}:`)
}

export function getLibraryById(id) {
  return SOUNDFONT_LIBRARIES.find(lib => lib.id === id) || null
}

export function getDefaultLibrary() {
  return getLibraryById(DEFAULT_LIBRARY_ID)
}

/** Reverb of every library that does not bring its own. */
export const DEFAULT_REVERB = Object.freeze({ room: 0.4, damp: 0.4, width: 0.5, level: 0.3 })

/**
 * What to play when a library has no such preset. Only the custom library has several drum kits
 * and an upright piano; the reference libraries play the standard kit and the grand instead.
 * @param {string} key   'bank:program'
 * @param {(key: string) => boolean} has
 */
export function presetOrFallback(key, has) {
  if (has(key)) return key
  const other = key.startsWith('128:') ? '128:0' : key === '0:3' ? '0:0' : null
  return other && has(other) ? other : key
}

export function isPackLibrary(lib) {
  return lib?.type === 'packs'
}

export function isLibraryAvailable(lib) {
  return !!(lib && (isPackLibrary(lib) ? lib.baseUrl : lib.url))
}
