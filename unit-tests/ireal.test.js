import test from 'node:test'
import assert from 'node:assert/strict'
import { parseIReal } from '../src/lib/charts/ireal.js'
import { chordDisplayName } from '../src/utils/chordName.js'

// The scrambling of irealb:// links undoes itself, block by block, so the test can write links with it.
function scramble(text) {
  let out = '', s = text
  while (s.length > 50) {
    const part = s.slice(0, 50); s = s.slice(50)
    if (s.length < 2) { out += part; continue }
    const a = [...part]
    for (const i of [0, 1, 2, 3, 4, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]) { a[i] = part[49 - i]; a[49 - i] = part[i] }
    out += a.join('')
  }
  return out + s
}
const packed = music => '1r34LbKcu7' + scramble(music.replaceAll('   ', 'XyQ').replaceAll('| x', 'Kcl').replaceAll(' |', 'LZ'))
const link = (music, { title = 'Test', composer = 'Porter Cole', style = 'Medium Swing', key = 'C', bpm = 0 } = {}) => `irealb://${encodeURIComponent(`${title}=${composer}==${style}=${key}==${packed(music)}==${bpm}=0`)}`
const names = song => song.chords.map(c => chordDisplayName(c) + (c.beats ? `:${c.beats}` : '')).join(' ')
const read = music => names(parseIReal(link(music)).songs[0])

test('a chord starts in its cell: up to four in a bar', () => {
  assert.equal(read('[T44C^7   |A-7 D7 |G7,F7,E7,D7,|C   F7  Z'), 'Cmaj7 Am7:2 D7:2 G7:1 F7:1 E7:1 D7:1 C:2 F7:2')
  assert.equal(read('[T44C^7  G7|A-7 D7G7|C   |C Z'), 'Cmaj7:3 G7:1 Am7:2 D7:1 G7:1 C C')
  assert.equal(read('[T34C^7   |A-7 D7 Z'), 'Cmaj7 Am7:2 D7:1')
})

test('the fields of a song', () => {
  const { name, songs } = parseIReal(link('[T34E-7   |A7   Z', { title: "Someone's Waltz", key: 'D-', bpm: 140, style: 'Jazz Waltz' }))
  assert.equal(name, null)
  const { chords: _, ...rest } = songs[0]
  assert.deepEqual(rest, { title: "Someone's Waltz", composer: 'Cole Porter', style: 'Jazz Waltz', key: { root: 'D', type: 'minor' }, timeSignature: '3/4', tempo: 140 })
})

test('repeats, endings and repeated bars are written out', () => {
  assert.equal(read('{*AT44C   |D-7   |N1E-7   |A7   }            |N2D-7 G7 |C   ][*BF   | x  |G7   |r|  Z'), 'C Dm7 Em7 A7 C Dm7 Dm7:2 G7:2 C F F G7 F G7')
  assert.equal(read('{T44C   |F   }[G7   |C   Z'), 'C F C F G7 C')
  assert.equal(read('{T44C   |F <3x>  }[G7   Z'), 'C F C F C F G7')
  assert.equal(read('[T44C   |    |F   |n   Z'), 'C C F F')
  assert.equal(read('[T44C-   |W/Bb   |W/A   Z'), 'Cm Cm/Bb Cm/A')
  assert.equal(read('[T44C-7(Eb^7)   |F7   Z'), 'Cm7 F7')                 // small alternate chords are not played
})

test('D.C. and D.S. are followed; what is played once is not in the loop', () => {
  assert.equal(read('[*AT44C   |D   <Fine>|E   ][*BF   |G  <D.C. al Fine> Z'), 'C D E F G C D')
  assert.equal(read('[*AT44C   |D   Q|E   ][*BF   |G   <D.C. al Coda>]            [QA   |B   Z'), 'C D E F G C D A B')
  assert.equal(read('[*iT44A   |B   ]{*A C   |D   }Z'), 'C D C D')          // an introduction
  assert.equal(read('[*AT44C   |D   Q|E   |F   ]            [QA   |B   Z'), 'C D E F')   // a coda for the very end
})

test('playlists, HTML files, plain irealbook links, and rubbish', () => {
  const one = link('[T44C   Z', { title: 'One' }).slice(9), two = link('[T44F   Z', { title: 'Two & Three' }).slice(9)
  const list = `irealb://${one}${encodeURIComponent('===')}${two}${encodeURIComponent('===')}My%20list`
  const file = `<html><body><h3>My list</h3><a href="${list}">My list</a><a href="irealb://${one}">One</a></body></html>`
  const r = parseIReal(file)
  assert.deepEqual([r.name, r.songs.map(s => s.title)], ['My list', ['One', 'Two & Three']])
  const plain = parseIReal('irealbook://So%20Far%3DSomebody%3DBossa%20Nova%3DG-%3Dn%3DT44%5BG-7%20%20%20%7CDmin13%20%20%20%7CA7b9%20%20%20Z')
  assert.equal(names(plain.songs[0]), 'Gm7 Dm9 A7b9')
  assert.deepEqual(parseIReal('hello'), { name: null, songs: [], failed: [] })
  assert.deepEqual(parseIReal('irealb://A=B==Swing=C==broken==0=0').failed, ['A'])
  assert.deepEqual(parseIReal('').songs, [])
})
