import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import {
  api,
  type Album,
  type LibraryAlbum,
  type LibraryPlaylist,
  type LibrarySingle,
  type Playlist,
  type QualityGroup,
  type Song,
} from '../api/client'
import {
  dropAlbumKey,
  indexAlbumKey,
  isAlbumKeyVariantMatchIndexed,
  makeAlbumMatchKey,
  makeSongMatchKey,
} from '../lib/libraryMatchKey'
import { useEventStream } from './useEventStream'

type AlbumLookup = Pick<Album, 'id' | 'artistName' | 'name'> & {
  albumName?: string | null
  upc?: string | null
}
type SongLookup = Pick<Song, 'id' | 'artistName' | 'name'> & {
  songName?: string | null
  isrc?: string | null
}
type PlaylistLookup = Pick<Playlist, 'id'>

export type AlbumTrackPresence = {
  present: number
  expected: number
  complete: boolean
  folderExists: boolean
  tracks: Record<string, boolean>
}

type AlbumTracksLookup = {
  id: string
  artistName: string
  name: string
  upc?: string | null
  tracks: Array<{ id: string; name: string; isrc?: string | null }>
}

type LibraryPresenceContextValue = {
  loading: boolean
  ready: boolean
  error: string | null
  albums: LibraryAlbum[]
  singles: LibrarySingle[]
  playlists: LibraryPlaylist[]
  isAlbumInLibrary: (album: AlbumLookup | null | undefined) => boolean
  isSongInLibrary: (song: SongLookup | null | undefined) => boolean
  isPlaylistInLibrary: (playlist: PlaylistLookup | null | undefined) => boolean
  verifyAlbumPresence: (album: AlbumLookup | null | undefined, force?: boolean) => Promise<boolean>
  verifySongPresence: (song: SongLookup | null | undefined, force?: boolean) => Promise<boolean>
  verifyPlaylistPresence: (playlist: PlaylistLookup | null | undefined, force?: boolean) => Promise<boolean>
  verifyAlbumTracksPresence: (
    album: AlbumTracksLookup | null | undefined,
    force?: boolean,
  ) => Promise<AlbumTrackPresence | null>
  getAlbumTrackPresence: (albumId: string | null | undefined) => AlbumTrackPresence | null
  getAlbumVersionGroups: (album: AlbumLookup | null | undefined) => QualityGroup[]
  refreshLibraryPresence: (force?: boolean) => Promise<void>
}

type PresenceSnapshot = {
  albums: LibraryAlbum[]
  singles: LibrarySingle[]
  playlists: LibraryPlaylist[]
  albumKeys: Record<string, true>
  albumKeysByAlbum: Map<string, string[][]>
  songKeys: Record<string, true>
  playlistIds: Record<string, true>
  isrcs: Record<string, true>
  upcs: Record<string, true>
  albumVariants: Record<string, QualityGroup[]>
  albumTrackPresence: Record<string, AlbumTrackPresence>
}

const LibraryPresenceContext = createContext<LibraryPresenceContextValue | null>(null)

function normalizeIsrcClient(value: string | null | undefined): string {
  if (!value) return ''
  return String(value).toUpperCase().replace(/[\s\-]/g, '')
}

function normalizeUpcClient(value: string | null | undefined): string {
  if (!value) return ''
  return String(value).replace(/\D/g, '')
}

export function LibraryPresenceProvider({ children }: { children: React.ReactNode }) {
  const [snapshot, setSnapshot] = useState<PresenceSnapshot>({
    albums: [],
    singles: [],
    playlists: [],
    albumKeys: {},
    albumKeysByAlbum: new Map(),
    songKeys: {},
    playlistIds: {},
    isrcs: {},
    upcs: {},
    albumVariants: {},
    albumTrackPresence: {},
  })
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestIdRef = useRef(0)
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const etagRef = useRef<string | null>(null)
  const snapshotRef = useRef(snapshot)
  snapshotRef.current = snapshot

  const loadSnapshot = useCallback(async (silent = false, force = false) => {
    const requestId = ++requestIdRef.current
    if (!silent) setLoading(true)
    setError(null)
    try {
      const res = await api.libraryConditional(etagRef.current, force)
      if (requestId !== requestIdRef.current) return
      if (res.etag) etagRef.current = res.etag
      if (res.notModified) {
        setReady(true)
        return
      }
      const r = res.data
      const variants = r.albumVersionGroups || r.albumVariants || {}
      setSnapshot((prev) => ({
        ...buildSnapshot(
          r.albums,
          r.singles,
          r.playlists || [],
          r.playlistIds || [],
          r.songKeys || [],
          r.albumKeys || [],
          r.isrcs || [],
          r.upcs || [],
          Object.entries(variants),
        ),
        albumTrackPresence: prev.albumTrackPresence,
      }))
      setReady(true)
    } catch (err: any) {
      if (requestId === requestIdRef.current) {
        setError(err?.message || 'Failed to load library')
      }
    } finally {
      if (requestId === requestIdRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadSnapshot(false, false)
  }, [loadSnapshot])

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current)
    }
  }, [])

  const scheduleSilentRefresh = useCallback(
    (delayMs = 800) => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = setTimeout(() => {
        refreshTimerRef.current = null
        void loadSnapshot(true, false)
      }, delayMs)
    },
    [loadSnapshot],
  )

  useEventStream((type, data) => {
    if (type === 'tags.backfill.progress') {
      if (data?.done) scheduleSilentRefresh(400)
      return
    }
    if (type === 'library.changed') {
      scheduleSilentRefresh(250)
      return
    }
    if (type !== 'job.update' || data?.status !== 'done') return
    const albumId = String(data?.albumId || '')
    if (albumId) {
      setSnapshot((prev) => {
        if (!prev.albumTrackPresence[albumId]) return prev
        const next = { ...prev.albumTrackPresence }
        delete next[albumId]
        return { ...prev, albumTrackPresence: next }
      })
    }
    scheduleSilentRefresh(800)
  })

  const isAlbumInLibrary = useCallback(
    (album: AlbumLookup | null | undefined) => {
      const upc = normalizeUpcClient(album?.upc)
      if (upc && snapshot.upcs[upc]) return true
      const key = makeAlbumKey(album)
      if (!key) return false
      if (snapshot.albumKeys[key]) return true
      // multi-artist releases are often imported under a shorter artist folder
      return isAlbumKeyVariantMatchIndexed(snapshot.albumKeysByAlbum, key)
    },
    [snapshot.albumKeys, snapshot.albumKeysByAlbum, snapshot.upcs],
  )

  const isSongInLibrary = useCallback(
    (song: SongLookup | null | undefined) => {
      const isrc = normalizeIsrcClient(song?.isrc)
      if (isrc && snapshot.isrcs[isrc]) return true
      const key = makeSongKey(song)
      return Boolean(key && snapshot.songKeys[key])
    },
    [snapshot.songKeys, snapshot.isrcs],
  )

  const getAlbumVersionGroups = useCallback(
    (album: AlbumLookup | null | undefined) => {
      const groups = new Set<QualityGroup>()
      const upc = normalizeUpcClient(album?.upc)
      if (upc && snapshot.upcs[upc]) groups.add('lossless')
      const key = makeAlbumKey(album)
      if (key && snapshot.albumKeys[key]) groups.add('lossless')
      if (key) {
        for (const g of snapshot.albumVariants[key] || []) groups.add(g)
      }
      return Array.from(groups)
    },
    [snapshot.albumKeys, snapshot.albumVariants, snapshot.upcs],
  )

  const isPlaylistInLibrary = useCallback(
    (playlist: PlaylistLookup | null | undefined) => {
      const id = String(playlist?.id || '')
      return Boolean(id && snapshot.playlistIds[id])
    },
    [snapshot.playlistIds],
  )

  // All verify* helpers read snapshotRef so their callback identity stays
  // stable across snapshot updates and never re-triggers page load effects.
  const verifyAlbumPresence = useCallback(
    async (album: AlbumLookup | null | undefined, force = false) => {
      const artistName = String(album?.artistName || '').trim()
      const albumName = getAlbumName(album)
      const key = makeAlbumKey(album)
      const upc = normalizeUpcClient(album?.upc)
      if (!artistName || !albumName) return false
      const cur = snapshotRef.current
      if (!force) {
        if (upc && cur.upcs[upc]) return true
        if (key && cur.albumKeys[key]) return true
      }
      if (!key && !upc) return false
      const requestId = String(album?.id || key || upc)
      const r = await api.libraryPresence({
        albums: [{ id: requestId, artistName, albumName, upc: upc || null }],
      })
      const present = Boolean(r.albums?.[requestId])
      setSnapshot((prev) => applyAlbumPresence(prev, { key, upc, present }))
      return present
    },
    [],
  )

  const verifySongPresence = useCallback(
    async (song: SongLookup | null | undefined, force = false) => {
      const artistName = String(song?.artistName || '').trim()
      const songName = getSongName(song)
      const key = makeSongKey(song)
      const isrc = normalizeIsrcClient(song?.isrc)
      if (!artistName || !songName) return false
      const cur = snapshotRef.current
      if (!force) {
        if (isrc && cur.isrcs[isrc]) return true
        if (key && cur.songKeys[key]) return true
      }
      if (!key && !isrc) return false
      const requestId = String(song?.id || key || isrc)
      const r = await api.libraryPresence({
        songs: [{ id: requestId, artistName, songName, isrc: isrc || null }],
      })
      const present = Boolean(r.songs?.[requestId])
      if (present) {
        setSnapshot((prev) => {
          let next = prev
          if (key && !prev.songKeys[key]) {
            next = { ...next, songKeys: { ...next.songKeys, [key]: true } }
          }
          if (isrc && !prev.isrcs[isrc]) {
            next = { ...next, isrcs: { ...next.isrcs, [isrc]: true } }
          }
          return next
        })
      } else if (key) {
        setSnapshot((prev) => {
          if (!prev.songKeys[key]) return prev
          const next = { ...prev.songKeys }
          delete next[key]
          return { ...prev, songKeys: next }
        })
      }
      return present
    },
    [],
  )

  const verifyPlaylistPresence = useCallback(
    async (playlist: PlaylistLookup | null | undefined, force = false) => {
      const id = String(playlist?.id || '')
      if (!id) return false
      if (!force && snapshotRef.current.playlistIds[id]) return true
      const r = await api.libraryPresence({ playlists: [{ id }] })
      const present = Boolean(r.playlists?.[id])
      setSnapshot((prev) => {
        if (present === Boolean(prev.playlistIds[id])) return prev
        const next = { ...prev.playlistIds }
        if (present) next[id] = true
        else delete next[id]
        return { ...prev, playlistIds: next }
      })
      return present
    },
    [],
  )

  const verifyAlbumTracksPresence = useCallback(
    async (album: AlbumTracksLookup | null | undefined, force = false) => {
      const id = String(album?.id || '')
      const artistName = String(album?.artistName || '').trim()
      const albumName = String(album?.name || '').trim()
      const tracks = (album?.tracks || []).filter((t) => t && t.id && t.name)
      if (!id || !artistName || !albumName || tracks.length === 0) return null
      if (!force && snapshotRef.current.albumTrackPresence[id]) {
        return snapshotRef.current.albumTrackPresence[id]
      }
      const key = makeAlbumKey(album)
      const upc = normalizeUpcClient(album?.upc)
      const r = await api.libraryPresence({
        albums: [{ id, artistName, albumName, upc: upc || null }],
        albumTracks: [
          {
            id,
            artistName,
            albumName,
            tracks: tracks.map((t) => ({
              id: String(t.id),
              name: String(t.name),
              isrc: t.isrc || null,
            })),
          },
        ],
      })
      const entry = r.albumTracks?.[id] || null
      const albumPresent = Boolean(r.albums?.[id])
      setSnapshot((prev) => {
        let next = applyAlbumPresence(prev, { key, upc, present: albumPresent })
        if (entry) {
          next = {
            ...next,
            albumTrackPresence: { ...next.albumTrackPresence, [id]: entry },
          }
        }
        return next
      })
      return entry
    },
    [],
  )

  const getAlbumTrackPresence = useCallback(
    (albumId: string | null | undefined) => {
      const id = String(albumId || '')
      if (!id) return null
      return snapshot.albumTrackPresence[id] || null
    },
    [snapshot.albumTrackPresence],
  )

  const refreshLibraryPresence = useCallback(
    async (force = false) => {
      await loadSnapshot(true, force)
    },
    [loadSnapshot],
  )

  const value = useMemo<LibraryPresenceContextValue>(
    () => ({
      loading,
      ready,
      error,
      albums: snapshot.albums,
      singles: snapshot.singles,
      playlists: snapshot.playlists,
      isAlbumInLibrary,
      isSongInLibrary,
      isPlaylistInLibrary,
      verifyAlbumPresence,
      verifySongPresence,
      verifyPlaylistPresence,
      verifyAlbumTracksPresence,
      getAlbumTrackPresence,
      getAlbumVersionGroups,
      refreshLibraryPresence,
    }),
    [
      loading,
      ready,
      error,
      snapshot.albums,
      snapshot.singles,
      snapshot.playlists,
      isAlbumInLibrary,
      isSongInLibrary,
      isPlaylistInLibrary,
      verifyAlbumPresence,
      verifySongPresence,
      verifyPlaylistPresence,
      verifyAlbumTracksPresence,
      getAlbumTrackPresence,
      getAlbumVersionGroups,
      refreshLibraryPresence,
    ],
  )

  return (
    <LibraryPresenceContext.Provider value={value}>
      {children}
    </LibraryPresenceContext.Provider>
  )
}

export function useLibraryPresence() {
  const value = useContext(LibraryPresenceContext)
  if (!value) {
    throw new Error('useLibraryPresence must be used within LibraryPresenceProvider')
  }
  return value
}

function applyAlbumPresence(
  prev: PresenceSnapshot,
  { key, upc, present }: { key: string; upc: string; present: boolean },
): PresenceSnapshot {
  if (present) {
    let next = prev
    if (key && !prev.albumKeys[key]) {
      const nextByAlbum = new Map(prev.albumKeysByAlbum)
      indexAlbumKey(nextByAlbum, key)
      next = {
        ...next,
        albumKeys: { ...next.albumKeys, [key]: true },
        albumKeysByAlbum: nextByAlbum,
      }
    }
    if (upc && !prev.upcs[upc]) {
      next = { ...next, upcs: { ...next.upcs, [upc]: true } }
    }
    return next
  }
  if (key && prev.albumKeys[key]) {
    const nextKeys = { ...prev.albumKeys }
    delete nextKeys[key]
    const nextByAlbum = new Map(prev.albumKeysByAlbum)
    dropAlbumKey(nextByAlbum, key)
    return { ...prev, albumKeys: nextKeys, albumKeysByAlbum: nextByAlbum }
  }
  return prev
}

function buildSnapshot(
  albums: LibraryAlbum[],
  singles: LibrarySingle[],
  playlists: LibraryPlaylist[],
  playlistIdsArr: string[],
  songKeysArr: string[],
  albumKeysArr: string[] = [],
  isrcsArr: string[] = [],
  upcsArr: string[] = [],
  albumVariantsArr: Array<[string, QualityGroup[]]> = [],
): PresenceSnapshot {
  const albumKeys: Record<string, true> = {}
  const albumKeysByAlbum = new Map<string, string[][]>()
  const songKeys: Record<string, true> = {}
  const playlistIds: Record<string, true> = {}
  const isrcs: Record<string, true> = {}
  const upcs: Record<string, true> = {}

  const addAlbumKey = (key: string) => {
    if (!key || albumKeys[key]) return
    albumKeys[key] = true
    indexAlbumKey(albumKeysByAlbum, key)
  }

  for (const key of albumKeysArr || []) {
    if (key) addAlbumKey(String(key))
  }

  // Fallback if older server omitted albumKeys
  if (albumKeysArr.length === 0) {
    for (const album of albums) {
      addAlbumKey(makeAlbumKey(album))
    }
  }

  for (const single of singles) {
    const key = makeSongKey(single)
    if (key) songKeys[key] = true
  }

  for (const key of songKeysArr || []) {
    if (key) songKeys[String(key)] = true
  }

  for (const id of playlistIdsArr || []) {
    if (id) playlistIds[String(id)] = true
  }

  for (const isrc of isrcsArr || []) {
    const n = normalizeIsrcClient(isrc)
    if (n) isrcs[n] = true
  }

  for (const upc of upcsArr || []) {
    const n = normalizeUpcClient(upc)
    if (n) upcs[n] = true
  }

  const albumVariants: Record<string, QualityGroup[]> = {}
  for (const [key, groups] of albumVariantsArr || []) {
    if (key && Array.isArray(groups)) albumVariants[String(key)] = groups
  }

  return {
    albums,
    singles,
    playlists,
    albumKeys,
    albumKeysByAlbum,
    songKeys,
    playlistIds,
    isrcs,
    upcs,
    albumVariants,
    albumTrackPresence: {},
  }
}

function makeAlbumKey(album: AlbumLookup | LibraryAlbum | null | undefined) {
  return makeAlbumMatchKey(album?.artistName, getAlbumName(album))
}

function makeSongKey(song: SongLookup | LibrarySingle | null | undefined) {
  return makeSongMatchKey(song?.artistName, getSongName(song))
}

function getAlbumName(album: AlbumLookup | LibraryAlbum | null | undefined) {
  if (!album) return ''
  const albumName = 'albumName' in album ? album.albumName : album.name
  return String(albumName || '').trim()
}

function getSongName(song: SongLookup | LibrarySingle | null | undefined) {
  if (!song) return ''
  const songName = 'songName' in song ? song.songName : song.name
  return String(songName || '').trim()
}
