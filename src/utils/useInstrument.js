import { useEffect } from 'react';
import audioPlayer from './AudioPlayer';
import harmonicAudioPlayer from './HarmonicAudioPlayer';

/**
 * The instrument chosen on the screen is the one that sounds: from the first question, after every change, and also when
 * the exercise before this one was left on the other instrument. All exercises share the same two players.
 * @param {string} instrument  'piano' | 'guitar', for single notes and melodies
 * @param {string} chords      the instrument of the chords, when it is not the same one
 */
export function useInstrument(instrument, chords = instrument) {
  useEffect(() => {
    audioPlayer.setInstrument(instrument).catch(() => {});
    harmonicAudioPlayer.setInstrument(chords).catch(() => {});
  }, [instrument, chords]);
}
