/**
 * ownSamples.js — piano, guitar, bass and drums of the exercises: our own sounds, served by the app itself.
 *
 * Made from CC0 recordings by custom-soundfont-v1/recorded/exercises.py. Nobody to credit, no other site to depend on.
 * Browsers keep the files for a year: a changed sound needs a new folder name.
 */
export const OWN_SAMPLES = '/audio/own-v1'

/** Options for Tone.Sampler: { baseUrl, urls }. File "Cs4.mp3" is the note C#4. */
const sampler = (folder, notes) => ({
  baseUrl: `${OWN_SAMPLES}/${folder}/`,
  urls: Object.fromEntries(notes.split(' ').map(n => [n.replace('s', '#'), `${n}.mp3`])),
})

export const PIANO = sampler('piano', 'C2 E2 Gs2 C3 E3 Gs3 C4 E4 Gs4 C5 E5 Gs5 C6 E6')
export const GUITAR = sampler('guitar', 'E2 A2 D3 F3 G3 As3 C4 D4 E4 G4 B4 Ds5 G5')
export const BASS = sampler('bass', 'A1 C2 Ds2 Fs2 A2 C3 Ds3 Fs3 A3 C4')

/** One hit per lane of the drum machine (src/utils/rhythm/drumModel.js, LANE_ORDER). */
export const drumUrl = lane => `${OWN_SAMPLES}/drums/${lane}.mp3`
