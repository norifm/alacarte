import { getAppleCooldownMs } from './appleApi.mjs'
import { runInLane } from './appleGateway.mjs'
import { findCatalogMatch, matchKey } from './appleLibraryApi.mjs'
import { getDb } from './db.mjs'
import { emitEvent } from './eventBus.mjs'

// Some library items come from Apple without the id of their catalog entry, which opening and
// downloading them needs. It is looked up with a catalog search, one at a time behind everything
// else, and what was found (or not) is kept in library.db.

const FOUND_TTL_MS = 90 * 24 * 60 * 60 * 1000
const MISS_TTL_MS = 3 * 24 * 60 * 60 * 1000

const searchable = (kind, item) => kind !== 'playlists' && !item.catalogId && item.name && item.artistName

// The stored answer, null for "not in the catalog", undefined when it has to be looked up.
function stored(kind, item, storefront) {
  const row = getDb()
    .prepare('SELECT catalog_id, album_id, checked_at FROM cloud_matches WHERE storefront = ? AND kind = ? AND name_key = ?')
    .get(storefront, kind, matchKey(item))
  if (!row || Date.now() - row.checked_at > (row.catalog_id ? FOUND_TTL_MS : MISS_TTL_MS)) return undefined
  return row.catalog_id ? { catalogId: row.catalog_id, albumId: row.album_id } : null
}

function store(kind, item, storefront, match) {
  getDb()
    .prepare('INSERT OR REPLACE INTO cloud_matches (storefront, kind, name_key, catalog_id, album_id, checked_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(storefront, kind, matchKey(item), match?.catalogId ?? null, match?.albumId ?? null, Date.now())
}

function apply(kind, item, match) {
  item.catalogId = match.catalogId
  if (kind === 'songs') item.catalogAlbumId = match.albumId || item.catalogAlbumId || null
  item.downloadable = true
}

async function lookUp(kind, item, account) {
  const match = await findCatalogMatch(kind, item, account)
  store(kind, item, account.storefront, match)
  return match
}

const waiting = new Map() // storefront, kind and name -> { kind, items, account }
let running = false

// Fills in the ids that are known and looks the others up later. The open pages hear of
// those through cloud-library.matched.
export function fillMatches(kind, items, account) {
  for (const item of items) {
    if (!searchable(kind, item)) continue
    const match = stored(kind, item, account.storefront)
    if (match) apply(kind, item, match)
    if (match !== undefined) continue
    const key = `${account.storefront}|${kind}|${matchKey(item)}`
    const entry = waiting.get(key)
    if (!entry) waiting.set(key, { kind, items: new Set([item]), account })
    else entry.items.add(item)
  }
  if (waiting.size && !running) void runInLane('background', lookUpWaiting)
}

async function lookUpWaiting() {
  running = true
  for (const [key, { kind, items, account }] of waiting) {
    try {
      const match = await lookUp(kind, [...items][0], account)
      if (match) {
        for (const item of items) apply(kind, item, match)
        emitEvent('cloud-library.matched', {
          kind,
          items: [...items].map(({ libraryId, catalogId, catalogAlbumId }) => ({ libraryId, catalogId, catalogAlbumId })),
        })
      }
    } catch (err) {
      console.warn(`[cloud-library] catalog lookup failed: ${err.message}`)
      // Every other one would fail too. The next visit asks for them again.
      if (getAppleCooldownMs() > 0) waiting.clear()
    }
    waiting.delete(key)
  }
  running = false
}

export function dropWaitingMatches() {
  waiting.clear()
}

// The same for a download of everything, which needs the ids before it can go on.
export async function findMatches(kind, items, account) {
  const left = items.filter((item) => {
    if (!searchable(kind, item)) return false
    const match = stored(kind, item, account.storefront)
    if (match) apply(kind, item, match)
    return match === undefined
  })
  const worker = async () => {
    while (left.length) {
      const item = left.shift()
      try {
        const match = stored(kind, item, account.storefront) ?? (await lookUp(kind, item, account))
        if (match) apply(kind, item, match)
      } catch (err) {
        console.warn(`[cloud-library] catalog lookup failed: ${err.message}`)
      }
    }
  }
  await runInLane('batch', () => Promise.all([worker(), worker(), worker()]))
}
