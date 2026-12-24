/**
 * Playlists brought from iReal Pro, kept on the student's device. A playlist may hold 1,500 songs, more than
 * localStorage has room for, so they live in IndexedDB: { id, name, songs, at }.
 */
const DB = 'backing-imports', STORE = 'playlists'

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function run(mode, action) {
  const db = await open()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = action(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req.result)
      tx.onerror = tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export const listPlaylists = async () => (await run('readonly', s => s.getAll())).sort((a, b) => b.at - a.at)
export const savePlaylist = playlist => run('readwrite', s => s.put(playlist))
export const deletePlaylist = id => run('readwrite', s => s.delete(id))
