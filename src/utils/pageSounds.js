/**
 * pageSounds.js — a sound belongs to the screen that started it.
 *
 * An exercise plays a sequence: cadence, a wait, the question. When the student left in the middle, the rest went on over the
 * next screen for up to seven seconds. Leaving a screen (components/common/PageSounds.jsx) now silences the players, and a
 * sequence that is waiting ends where it waits. No imports, so the main bundle can use it without loading any audio.
 */
let page = 0;
const players = new Set();

/** Called on leaving, for whatever is sounding or scheduled. */
export function onLeavePage(stop) {
  players.add(stop);
}

export function leavePage() {
  page++;
  players.forEach(stop => stop());
}

/** The promise, for as long as this screen is open. After that nobody waits for it any more: it never resolves. */
export async function onThisPage(promise) {
  const mine = page;
  const value = await promise;
  return mine === page ? value : new Promise(() => {});
}

/** setTimeout for as long as this screen is open: the next question must not start over the next screen. */
export function later(run, ms) {
  const mine = page;
  return setTimeout(() => { if (mine === page) run(); }, ms);
}

/** A wait inside a sequence of sounds. */
export const pause = ms => onThisPage(new Promise(done => setTimeout(done, ms)));
