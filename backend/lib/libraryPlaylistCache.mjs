import { getLibraryPlaylistDetail } from './appleLibraryApi.mjs'
import { accountKey } from './cloudLists.mjs'
import { getDb } from './db.mjs'

// Apple gives a library playlist 100 songs at a time, which is ten seconds for a long one. What
// was read is kept, and a visit only asks whether the playlist has changed since.

const KEPT = 50
// The catalog behind the songs changes without the playlist's own date moving.
const REREAD_MS = 24 * 60 * 60 * 1000

const inFlight = new Map()

export function getLibraryPlaylistCached({ libraryId, ...account }) {
  const owner = accountKey(account)
  const key = `${owner}|${libraryId}`
  if (!inFlight.has(key)) {
    inFlight.set(key, load(owner, libraryId, account).finally(() => inFlight.delete(key)))
  }
  return inFlight.get(key)
}

async function load(owner, libraryId, { mediaUserToken, language }) {
  const db = getDb()
  const row = db.prepare('SELECT detail, read_at FROM cloud_playlists WHERE account = ? AND library_id = ?').get(owner, libraryId)
  const known = row && Date.now() - row.read_at < REREAD_MS ? JSON.parse(row.detail) : null
  const detail = await getLibraryPlaylistDetail({ libraryId, mediaUserToken, language, known })
  if (detail && detail !== known) {
    db.prepare('INSERT OR REPLACE INTO cloud_playlists (account, library_id, detail, read_at) VALUES (?, ?, ?, ?)')
      .run(owner, libraryId, JSON.stringify(detail), Date.now())
    db.prepare(
      'DELETE FROM cloud_playlists WHERE rowid NOT IN (SELECT rowid FROM cloud_playlists ORDER BY read_at DESC LIMIT ?)',
    ).run(KEPT)
  }
  return detail
}
