/**
 * Decoders disagree about the silence at the start of an mp3: none in Chrome, up to 50 ms elsewhere.
 * A rhythm exercise needs the hit itself at time zero, so cut whatever comes before it.
 * @param {AudioBuffer} buffer
 * @param {BaseAudioContext} context
 * @returns {AudioBuffer}
 */
export function fromOnset(buffer, context) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  let peak = 0;
  for (const data of channels) for (const v of data) peak = Math.max(peak, Math.abs(v));
  const first = Math.min(...channels.map(data => {
    const at = data.findIndex(v => Math.abs(v) > peak * 0.02);
    return at < 0 ? 0 : at;
  }));
  const skip = Math.max(0, first - Math.round(buffer.sampleRate * 0.0005));
  if (!skip) return buffer;
  const out = context.createBuffer(channels.length, buffer.length - skip, buffer.sampleRate);
  channels.forEach((data, c) => out.getChannelData(c).set(data.subarray(skip)));
  return out;
}
