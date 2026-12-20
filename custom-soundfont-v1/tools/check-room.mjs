// With the local dashboard running, exercise every full-band preview over HTTP.
import assert from 'node:assert/strict'

const base = 'http://127.0.0.1:5198'
const { styles, version } = await (await fetch(base + '/api/styles')).json()
assert.ok(styles.length)
assert.equal(new Set(styles.map(s => s.id)).size, styles.length)
assert.equal((await fetch(base + '/audio/band?style=unknown')).status, 404)
const queue = [...styles]
async function worker() {
  while (queue.length) {
    const { id } = queue.shift()
    const res = await fetch(base + '/audio/band?style=' + encodeURIComponent(id))
    assert.ok(res.ok, id)
    assert.equal(res.headers.get('x-pack-version'), version, id)
    const buffer = Buffer.from(await res.arrayBuffer())
    assert.equal(buffer.toString('ascii', 0, 4), 'RIFF', id)
    assert.equal(buffer.readUInt16LE(22), 2, id)
    assert.equal(buffer.readUInt16LE(34), 16, id)
    const pcm = new Int16Array(buffer.buffer, buffer.byteOffset + 44, (buffer.length - 44) / 2)
    let peak = 0
    for (const x of pcm) peak = Math.max(peak, Math.abs(x))
    const seconds = pcm.length / (2 * buffer.readUInt32LE(24))
    console.log(id, seconds.toFixed(2), peak)
    assert.ok(peak > 1000 && peak < 32767 && seconds > 9, id)
  }
}
await Promise.all([worker(), worker()])
console.log(`Checked ${styles.length} styles on ${version}`)
