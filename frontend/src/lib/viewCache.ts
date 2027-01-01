type Entry<T> = {
  at: number
  value: T
}

const MAX_ENTRIES = 200
const cache = new Map<string, Entry<unknown>>()

export function getViewCache<T>(key: string, maxAgeMs = 15 * 60 * 1000): T | null {
  const hit = cache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at >= maxAgeMs) {
    cache.delete(key)
    return null
  }
  cache.delete(key)
  cache.set(key, hit)
  return hit.value as T
}

export function isViewFresh(key: string, freshMs = 5 * 60 * 1000): boolean {
  const hit = cache.get(key)
  return Boolean(hit && Date.now() - hit.at < freshMs)
}

export function setViewCache<T>(key: string, value: T): void {
  if (cache.has(key)) cache.delete(key)
  cache.set(key, { at: Date.now(), value })
  if (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
}

/** Keeps what a card shows, so the page it opens has its head at once. */
export function know(kind: 'album' | 'artist' | 'playlist', id: string, value: unknown): void {
  setViewCache(`known:${kind}:${id}`, value)
}

export const known = <T>(kind: 'album' | 'artist' | 'playlist', id: string | null | undefined) =>
  id ? getViewCache<T>(`known:${kind}:${id}`) : null

export function clearViewCache(): void {
  cache.clear()
}
