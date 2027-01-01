import { loadArtistCatalog as loadArtistCatalogRaw, loadWholeArtistCatalog } from './artistCatalog.mjs'
import { AUTO_LIMITS, resolveIntervalMs } from './checkInterval.mjs'
import { readSettings } from './settingsStore.mjs'

const cache = new Map()
const inFlight = new Map()
const stats = { hits: 0, misses: 0, coalesced: 0, lastReset: Date.now() }

const HARD_TTL_CEILING = 6 * 60 * 60 * 1000
const HARD_TTL_FLOOR = 30 * 1000

function makeKey({ artistId, storefront, language, explicitFilter }) {
  return [
    String(storefront || 'us'),
    String(language || 'en-US'),
    String(explicitFilter || 'explicit'),
    String(artistId || ''),
  ].join('|')
}

async function currentTtlMs(followedCount) {
  try {
    const settings = await readSettings()
    const n = Number.isFinite(followedCount) ? followedCount : 1
    const interval = resolveIntervalMs(settings.autoDownloadCheckFrequency, n)
    if (!Number.isFinite(interval)) return HARD_TTL_CEILING
    return Math.min(HARD_TTL_CEILING, Math.max(HARD_TTL_FLOOR, interval))
  } catch {
    return AUTO_LIMITS.MIN_AUTO_INTERVAL
  }
}

export async function loadArtistCatalogCached(opts, { force = false, followedCount } = {}) {
  const key = makeKey(opts)
  const now = Date.now()
  if (!force) {
    const hit = cache.get(key)
    if (hit) {
      const ttl = hit.ttlMs ?? (await currentTtlMs())
      if (now - hit.fetchedAt < ttl) {
        stats.hits += 1
        return hit.catalog
      }
    }
  }
  const pending = inFlight.get(key)
  if (pending) {
    stats.coalesced += 1
    return pending
  }
  stats.misses += 1
  sweepExpired(now)
  // Nothing is awaited before the request is noted, or a second caller would send it again.
  const promise = Promise.all([loadArtistCatalogRaw(opts), currentTtlMs(followedCount)])
    .then(([catalog, ttlMs]) => {
      if (catalog) {
        cache.set(key, { catalog, fetchedAt: Date.now(), ttlMs })
      }
      return catalog
    })
    .finally(() => {
      inFlight.delete(key)
    })
  inFlight.set(key, promise)
  return promise
}

// Whole discographies, for the artist page only. They are kept apart because
// follows, auto-downloads and the missing counts work from the short list: old
// releases showing up there would look new.
const wholeCache = new Map()
const wholeInFlight = new Map()

// Apple's order moves over time. Continuing a list read longer ago than this
// could skip releases, so it is read from the start again.
const CONTINUE_LIST_MS = 10 * 60 * 1000

export async function loadWholeArtistCatalogCached(opts) {
  const base = await loadArtistCatalogCached(opts)
  if (!base?.more) return base
  const key = makeKey(opts)
  // Lives exactly as long as the short list it was built on.
  const hit = wholeCache.get(key)
  if (hit?.base === base) return hit.catalog
  const pending = wholeInFlight.get(key)
  if (pending) return pending
  const age = Date.now() - (cache.get(key)?.fetchedAt ?? 0)
  const from = age < CONTINUE_LIST_MS ? base.more.offset : 0
  const promise = loadWholeArtistCatalog(base, { ...opts, from })
    .then(({ catalog, complete }) => {
      if (complete) wholeCache.set(key, { base, catalog, fetchedAt: Date.now() })
      return catalog
    })
    .finally(() => {
      wholeInFlight.delete(key)
    })
  wholeInFlight.set(key, promise)
  return promise
}

// Every artist page visited adds an entry. Stale entries are still useful
// to peekAnyCachedCatalog for a while, so only those older than a day are
// dropped, which keeps the cache from growing for as long as the server runs.
const SWEEP_AFTER_MS = 24 * 60 * 60 * 1000

function sweepExpired(now) {
  for (const map of [cache, wholeCache]) {
    for (const [key, entry] of map) {
      if (now - entry.fetchedAt >= SWEEP_AFTER_MS) map.delete(key)
    }
  }
}

export function peekArtistCatalog(opts) {
  const key = makeKey(opts)
  const hit = cache.get(key)
  return hit?.catalog || null
}

export function peekAnyCachedCatalog(artistId) {
  if (!artistId) return null
  for (const [key, value] of cache.entries()) {
    if (key.endsWith(`|${artistId}`)) return value.catalog
  }
  return null
}

export function invalidateArtistCatalog(artistId) {
  if (!artistId) {
    cache.clear()
    wholeCache.clear()
    return
  }
  for (const map of [cache, wholeCache]) {
    for (const key of [...map.keys()]) {
      if (key.endsWith(`|${artistId}`)) map.delete(key)
    }
  }
}

export function getArtistCatalogCacheStats() {
  return { ...stats, size: cache.size, inFlight: inFlight.size }
}
