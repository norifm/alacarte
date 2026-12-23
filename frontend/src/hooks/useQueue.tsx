import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react'

import { api, type Job, type PlaylistBackfill, type QueueState } from '../api/client'
import { useEventStream } from './useEventStream'

type QueueContextValue = {
  jobs: Job[]
  active: Job[]
  recent: Job[]
  loading: boolean
  backfill: PlaylistBackfill
  getAlbumJob: (albumId: string, includeFinished?: boolean, kind?: Job['kind']) => Job | null
  getSongJob: (songId: string, includeFinished?: boolean) => Job | null
  getPlaylistJob: (playlistId: string | null, libraryId?: string | null, includeFinished?: boolean) => Job | null
} & QueueState

const QueueContext = createContext<boolean>(false)

const isActiveJob = (j: Job) => j.status === 'queued' || j.status === 'running'

type InternalState = {
  byId: Record<string, Job>
  loading: boolean
  queueState: QueueState
  backfill: PlaylistBackfill
  snapshot: QueueContextValue
}

function buildSnapshot(
  byId: Record<string, Job>,
  loading: boolean,
  queueState: QueueState,
  backfill: PlaylistBackfill,
): QueueContextValue {
  const list = Object.values(byId).sort(
    (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
  )
  const seq = (j: Job) => j.queueSeq ?? j.createdAt ?? 0
  const active = list
    .filter(isActiveJob)
    .sort((a, b) =>
      a.status !== b.status ? (a.status === 'running' ? -1 : 1) : seq(a) - seq(b),
    )

  const activeByAlbumAny = new Map<string, Job>()
  const anyByAlbumAny = new Map<string, Job>()
  const activeByAlbumKind = new Map<string, Job>()
  const doneByAlbumKind = new Map<string, Job>()
  const activeBySong = new Map<string, Job>()
  const anyBySong = new Map<string, Job>()
  const activeByPlaylist = new Map<string, Job>()
  const anyByPlaylist = new Map<string, Job>()
  const activeByLibPlaylist = new Map<string, Job>()
  const anyByLibPlaylist = new Map<string, Job>()

  for (const j of list) {
    const act = isActiveJob(j)
    if (j.albumId) {
      if (act && !activeByAlbumAny.has(j.albumId)) activeByAlbumAny.set(j.albumId, j)
      if (!anyByAlbumAny.has(j.albumId)) anyByAlbumAny.set(j.albumId, j)
      if (j.kind === 'album') {
        if (act && !activeByAlbumKind.has(j.albumId)) activeByAlbumKind.set(j.albumId, j)
        if (j.status === 'done' && !doneByAlbumKind.has(j.albumId)) doneByAlbumKind.set(j.albumId, j)
      }
    }
    if (j.kind === 'song' && j.songId) {
      if (act && !activeBySong.has(j.songId)) activeBySong.set(j.songId, j)
      if (!anyBySong.has(j.songId)) anyBySong.set(j.songId, j)
    }
    if (j.kind === 'playlist') {
      if (j.playlistId) {
        if (act && !activeByPlaylist.has(j.playlistId)) activeByPlaylist.set(j.playlistId, j)
        if (!anyByPlaylist.has(j.playlistId)) anyByPlaylist.set(j.playlistId, j)
      }
      if (j.libraryPlaylistId) {
        if (act && !activeByLibPlaylist.has(j.libraryPlaylistId)) activeByLibPlaylist.set(j.libraryPlaylistId, j)
        if (!anyByLibPlaylist.has(j.libraryPlaylistId)) anyByLibPlaylist.set(j.libraryPlaylistId, j)
      }
    }
  }

  const getAlbumJob = (albumId: string, includeFinished = false, kind?: Job['kind']) => {
    if (!albumId) return null
    if (kind === 'album') {
      return activeByAlbumKind.get(albumId) || (includeFinished ? doneByAlbumKind.get(albumId) || null : null)
    }
    return activeByAlbumAny.get(albumId) || (includeFinished ? anyByAlbumAny.get(albumId) || null : null)
  }

  const getSongJob = (songId: string, includeFinished = false) => {
    if (!songId) return null
    return activeBySong.get(songId) || (includeFinished ? anyBySong.get(songId) || null : null)
  }

  const getPlaylistJob = (
    playlistId: string | null,
    libraryId: string | null = null,
    includeFinished = false,
  ) => {
    const act =
      (libraryId && activeByLibPlaylist.get(libraryId)) ||
      (playlistId && activeByPlaylist.get(playlistId)) ||
      null
    if (act) return act
    if (!includeFinished) return null
    return (
      (libraryId && anyByLibPlaylist.get(libraryId)) ||
      (playlistId && anyByPlaylist.get(playlistId)) ||
      null
    )
  }

  return {
    jobs: list,
    active,
    recent: list.filter((j) => j.status === 'done' || j.status === 'failed'),
    loading,
    backfill,
    getAlbumJob,
    getSongJob,
    getPlaylistJob,
    ...queueState,
  }
}

const initialQueueState: QueueState = { paused: false, interruption: null }
const initialBackfill: PlaylistBackfill = { waiting: 0, playlists: {} }

// Module-level external store so per-item hooks (useAlbumJob, useSongJob,
// usePlaylistJob) only re-render the single card/row whose Job reference
// actually changed instead of every card on the page on each progress tick.
let store: InternalState = {
  byId: {},
  loading: true,
  queueState: initialQueueState,
  backfill: initialBackfill,
  snapshot: buildSnapshot({}, true, initialQueueState, initialBackfill),
}
const listeners = new Set<() => void>()

function emitStore() {
  for (const l of listeners) l()
}

function updateStore(patch: Partial<Pick<InternalState, 'byId' | 'loading' | 'queueState' | 'backfill'>>) {
  const byId = patch.byId ?? store.byId
  const loading = patch.loading ?? store.loading
  const queueState = patch.queueState ?? store.queueState
  const backfill = patch.backfill ?? store.backfill
  store = {
    byId,
    loading,
    queueState,
    backfill,
    snapshot: buildSnapshot(byId, loading, queueState, backfill),
  }
  emitStore()
}

function subscribeQueue(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getQueueSnapshot() {
  return store.snapshot
}

export function QueueProvider({ children }: { children: ReactNode }) {
  const requestIdRef = useRef(0)
  const wasOpenRef = useRef(false)

  const loadSnapshot = () => {
    const requestId = ++requestIdRef.current
    return api
      .queue()
      .then((r) => {
        if (requestId !== requestIdRef.current) return
        // The newer copy wins: an event can overtake this answer, and after a
        // dropped connection this answer has what the events missed.
        const byId = { ...store.byId }
        for (const j of r.jobs) {
          if (!((byId[j.id]?.updatedAt || 0) > (j.updatedAt || 0))) byId[j.id] = j
        }
        updateStore({
          byId,
          queueState: { paused: r.paused, interruption: r.interruption },
          backfill: r.backfill,
          loading: false,
        })
      })
      .catch(() => {
        if (requestId === requestIdRef.current && store.loading) {
          updateStore({ loading: false })
        }
      })
  }

  useEffect(() => {
    void loadSnapshot()
    return () => {
      requestIdRef.current += 1
    }
  }, [])

  useEventStream(
    (type, data) => {
      if (type === 'job.created' || type === 'job.update') {
        const prevJob = store.byId[data.id]
        const merged = prevJob ? { ...prevJob, ...data } : data
        updateStore({ byId: { ...store.byId, [data.id]: merged } })
      } else if (type === 'queue.state') {
        updateStore({ queueState: { paused: data.paused, interruption: data.interruption } })
      } else if (type === 'playlist-following.backfill') {
        updateStore({ backfill: data })
      }
    },
    {
      onStatusChange: (s) => {
        if (s !== 'open') return
        if (wasOpenRef.current) void loadSnapshot()
        wasOpenRef.current = true
      },
    },
  )

  return <QueueContext.Provider value={true}>{children}</QueueContext.Provider>
}

export function useQueue(): QueueContextValue {
  const mounted = useContext(QueueContext)
  if (!mounted) throw new Error('useQueue must be used within QueueProvider')
  return useSyncExternalStore(subscribeQueue, getQueueSnapshot)
}

export function useAlbumJob(
  albumId: string,
  includeFinished = false,
  kind?: Job['kind'],
): Job | null {
  const selector = useCallback(
    () => store.snapshot.getAlbumJob(albumId, includeFinished, kind),
    [albumId, includeFinished, kind],
  )
  return useSyncExternalStore(subscribeQueue, selector)
}

export function useSongJob(songId: string, includeFinished = false): Job | null {
  const selector = useCallback(
    () => store.snapshot.getSongJob(songId, includeFinished),
    [songId, includeFinished],
  )
  return useSyncExternalStore(subscribeQueue, selector)
}

export function usePlaylistJob(
  playlistId: string | null,
  libraryId: string | null = null,
  includeFinished = false,
): Job | null {
  const selector = useCallback(
    () => store.snapshot.getPlaylistJob(playlistId, libraryId, includeFinished),
    [playlistId, libraryId, includeFinished],
  )
  return useSyncExternalStore(subscribeQueue, selector)
}
