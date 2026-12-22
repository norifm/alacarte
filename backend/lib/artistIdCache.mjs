import { getDb, inTransaction } from './db.mjs'

// Apple artist IDs by artist name, kept in library.db. One artist can be stored
// under several names (spellings, languages): every name that is looked up or seen
// in a search result gets its own row pointing at the same ID.

export const ARTIST_FOUND_TTL_MS = 90 * 24 * 60 * 60 * 1000
export const ARTIST_MISS_TTL_MS = 7 * 24 * 60 * 60 * 1000

const normCache = new Map()
const NORM_CACHE_MAX = 8192

// Letters and digits of any script, so CJK, Cyrillic etc. names have a key too.
export function normalizeArtistName(value) {
  const raw = String(value || '')
  if (!raw) return ''
  const cached = normCache.get(raw)
  if (cached !== undefined) return cached
  const out = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  if (normCache.size >= NORM_CACHE_MAX) normCache.clear()
  normCache.set(raw, out)
  return out
}

// Per-storefront in-memory mirror of artist_ids so hot /api/library and
// /api/search requests never scan SQLite on every call.
let cachedDb = null
const storefrontRows = new Map() // storefront -> Map<name_key, { artist_id, resolved_at }>
const storefrontVersion = new Map() // storefront -> number
const resolvedViewCache = new Map() // storefront -> { version, expiresAt, map }

function ensureStorefrontMap(db, storefront) {
  if (cachedDb !== db) {
    cachedDb = db
    storefrontRows.clear()
    storefrontVersion.clear()
    resolvedViewCache.clear()
  }
  let entries = storefrontRows.get(storefront)
  if (!entries) {
    entries = new Map()
    const rows = db
      .prepare('SELECT name_key, artist_id, resolved_at FROM artist_ids WHERE storefront = ?')
      .all(storefront)
    for (const row of rows) {
      entries.set(row.name_key, {
        artist_id: row.artist_id,
        resolved_at: row.resolved_at,
      })
    }
    storefrontRows.set(storefront, entries)
    storefrontVersion.set(storefront, (storefrontVersion.get(storefront) || 0) + 1)
  }
  return entries
}

export function getArtistIdsVersion(storefront) {
  return storefrontVersion.get(storefront) || 0
}

// Fresh rows for a storefront as name key -> id (null = looked up, no match), or
// null when the database is unavailable.
export function readStoredArtistIds(storefront) {
  try {
    const db = getDb()
    const entries = ensureStorefrontMap(db, storefront)
    const now = Date.now()
    const version = storefrontVersion.get(storefront) || 0
    const cachedView = resolvedViewCache.get(storefront)
    if (cachedView && cachedView.version === version && now < cachedView.expiresAt) {
      return cachedView.map
    }
    const out = new Map()
    let earliestExpiry = Infinity
    for (const [key, row] of entries) {
      const ttl = row.artist_id ? ARTIST_FOUND_TTL_MS : ARTIST_MISS_TTL_MS
      const exp = row.resolved_at + ttl
      if (now < exp) {
        out.set(key, row.artist_id)
        if (exp < earliestExpiry) earliestExpiry = exp
      }
    }
    resolvedViewCache.set(storefront, { version, expiresAt: earliestExpiry, map: out })
    return out
  } catch (err) {
    console.error('artist id cache unavailable:', err.message)
    return null
  }
}

export function storeArtistId(storefront, key, artistId) {
  const db = getDb()
  const now = Date.now()
  db.prepare(
    `INSERT INTO artist_ids (storefront, name_key, artist_id, resolved_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(storefront, name_key) DO UPDATE SET
       artist_id = excluded.artist_id, resolved_at = excluded.resolved_at`,
  ).run(storefront, key, artistId, now)
  const entries = ensureStorefrontMap(db, storefront)
  entries.set(key, { artist_id: artistId, resolved_at: now })
  storefrontVersion.set(storefront, (storefrontVersion.get(storefront) || 0) + 1)
  resolvedViewCache.delete(storefront)
}

// Free by-product of any Apple response that lists artists: remember each name that
// is unambiguous in that list and not already known. Never throws.
export function rememberArtistNames(storefront, artists) {
  try {
    const byKey = new Map()
    for (const a of artists || []) {
      const key = normalizeArtistName(a?.name)
      if (!key || !a?.id) continue
      const seen = byKey.get(key)
      byKey.set(key, seen && seen !== a.id ? null : String(a.id))
    }
    if (byKey.size === 0) return
    const known = readStoredArtistIds(storefront)
    if (!known) return
    const toInsert = []
    for (const [key, id] of byKey) {
      if (id && !known.get(key)) toInsert.push([key, id])
    }
    if (toInsert.length === 0) return
    const db = getDb()
    const now = Date.now()
    inTransaction((tx) => {
      const stmt = tx.prepare(
        `INSERT INTO artist_ids (storefront, name_key, artist_id, resolved_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(storefront, name_key) DO UPDATE SET
           artist_id = excluded.artist_id, resolved_at = excluded.resolved_at`,
      )
      for (const [key, id] of toInsert) {
        stmt.run(storefront, key, id, now)
      }
    })
    const entries = ensureStorefrontMap(db, storefront)
    for (const [key, id] of toInsert) {
      entries.set(key, { artist_id: id, resolved_at: now })
    }
    storefrontVersion.set(storefront, (storefrontVersion.get(storefront) || 0) + 1)
    resolvedViewCache.delete(storefront)
  } catch (err) {
    console.warn('[artist-ids] could not remember names:', err.message)
  }
}
