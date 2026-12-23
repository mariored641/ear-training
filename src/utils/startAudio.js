import * as Tone from 'tone';

/**
 * Start the audio, now or at the first touch.
 *
 * A page opened directly (refresh, shared link) may not make sound until the student touches it, and the browser does not
 * wake the audio by itself afterwards. Exercises that load their sound on opening waited for ever, and their play buttons
 * stayed silent. Moving inside the app counts as a touch, so it only happened after a refresh.
 */
const TOUCHES = ['pointerdown', 'pointerup', 'touchend', 'keydown'];
let waiting = false;

/** False before the first touch, and again after a phone call or a locked screen. */
export const isAudioAwake = () => Tone.getContext().state === 'running';

export function startAudio() {
  if (!waiting && !isAudioAwake()) {
    waiting = true;
    const wake = () => {
      Tone.start().then(() => {
        waiting = false;
        TOUCHES.forEach(type => window.removeEventListener(type, wake, true));
      }).catch(() => {});
    };
    TOUCHES.forEach(type => window.addEventListener(type, wake, true));
  }
  return Tone.start();
}
