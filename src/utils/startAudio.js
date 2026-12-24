import * as Tone from 'tone';

/**
 * Start the audio, now or at the next touch.
 *
 * A page opened directly (refresh, shared link) may not make sound until the student touches it, and a phone call or a
 * locked screen puts the audio to sleep again. The browser does not wake it by itself, so from the first exercise on every
 * touch does. Exercises that load their sound on opening waited for ever, and their play buttons stayed silent.
 */
const TOUCHES = ['pointerdown', 'pointerup', 'touchend', 'keydown'];
let listening = false;

export const isAudioAwake = () => Tone.getContext().state === 'running';

export function startAudio() {
  if (!listening) {
    listening = true;
    const wake = () => { if (!isAudioAwake()) Tone.start().catch(() => {}); };
    TOUCHES.forEach(type => window.addEventListener(type, wake, { capture: true, passive: true }));
  }
  return Tone.start();
}
