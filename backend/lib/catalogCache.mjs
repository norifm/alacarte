import { getAlbum, getPlaylist, searchCatalog } from './appleApi.mjs'

const ALBUM_TTL_MS = 15 * 60 * 1000
const PLAYLIST_TTL_MS = 10 * 60 * 1000
const SEARCH_TTL_MS = 5 * 60 * 1000

function createLruTtlCache({ max, ttlMs }) {
  const store = new Map() // key -> { at, value }
  const inFlight = new Map()

  function get(key) {
    const hit = store.get(key)
    if (!hit) return undefined
    if (Date.now() - hit.at >= ttlMs) {
      store.delete(key)
      return undefined
    }
    // Refresh recency for LRU eviction.
    store.delete(key)
    store.set(key, hit)
    return hit.value
  }

  function set(key, value) {
    if (store.has(key)) store.delete(key)
    store.set(key, { at: Date.now(), value })
    if (store.size > max) {
      store.delete(store.keys().next().value)
    }
  }

  async function load(key, fetcher) {
    const cached = get(key)
    if (cached !== undefined) return structuredClone(cached)
    let pending = inFlight.get(key)
    if (!pending) {
      pending = Promise.resolve()
        .then(fetcher)
        .then((value) => {
          if (value != null) set(key, value)
          return value
        })
        .finally(() => {
          if (inFlight.get(key) === pending) inFlight.delete(key)
        })
      inFlight.set(key, pending)
    }
    return structuredClone(await pending)
  }

  function peek(key) {
    const hit = get(key)
    return hit !== undefined ? structuredClone(hit) : null
  }

  function clear() {
    store.clear()
    inFlight.clear()
  }

  return { load, peek, set, clear, size: () => store.size }
}

const albumCache = createLruTtlCache({ max: 500, ttlMs: ALBUM_TTL_MS })
const playlistCache = createLruTtlCache({ max: 200, ttlMs: PLAYLIST_TTL_MS })
const searchCache = createLruTtlCache({ max: 300, ttlMs: SEARCH_TTL_MS })

const albumKey = ({ storefront, id, language = 'en-US' }) =>
  `${storefront || 'us'}|${language || 'en-US'}|${id}`

const playlistKey = ({ storefront, id, language = 'en-US' }) =>
  `${storefront || 'us'}|${language || 'en-US'}|${id}`

const searchKey = ({ storefront, term, types, limit, offset, language = 'en-US' }) =>
  `${storefront || 'us'}|${language || 'en-US'}|${types || ''}|${limit ?? 25}|${offset ?? 0}|${String(term || '').toLowerCase()}`

export function getAlbumCached(opts) {
  return albumCache.load(albumKey(opts), () => getAlbum(opts))
}

export function peekCachedAlbum(opts) {
  return albumCache.peek(albumKey(opts))
}

export function getPlaylistCached(opts) {
  return playlistCache.load(playlistKey(opts), () => getPlaylist(opts))
}

export function peekCachedPlaylist(opts) {
  return playlistCache.peek(playlistKey(opts))
}

export function searchCatalogCached(opts) {
  return searchCache.load(searchKey(opts), () => searchCatalog(opts))
}

export function clearCatalogCache() {
  albumCache.clear()
  playlistCache.clear()
  searchCache.clear()
}

export const __test__ = { createLruTtlCache }
