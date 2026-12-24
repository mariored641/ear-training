/**
 * Count clicks in a block of finished sound. A click is one step that stands far out of its surroundings.
 * A fixed limit alone does not work: bright percussion steps by more than 0.3 thousands of times a minute.
 * @param {Float32Array} samples
 * @returns {number}
 */
export function countClicks(samples) {
  const AROUND = 256
  let clicks = 0
  for (let i = 1; i < samples.length; i++) {
    const step = Math.abs(samples[i] - samples[i - 1])
    if (step <= 0.12) continue
    let sum = 0, n = 0
    for (let k = Math.max(1, i - AROUND); k < Math.min(samples.length, i + AROUND); k++, n++) {
      if (k !== i) sum += (samples[k] - samples[k - 1]) ** 2
    }
    if (step > 14 * Math.sqrt(sum / n) + 0.02) clicks++
  }
  return clicks
}
