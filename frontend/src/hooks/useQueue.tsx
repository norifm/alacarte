import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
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

const QueueContext = createContext<QueueContextValue | null>(null)

const isActiveJob = (j: Job) => j.status === 'queued' || j.status === 'running'

export function QueueProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<Record<string, Job>>({})
  const [loading, setLoading] = useState(true)
  const [queueState, setQueueState] = useState<QueueState>({ paused: false, interruption: null })
  const [backfill, setBackfill] = useState<PlaylistBackfill>({ waiting: 0, playlists: {} })
  const requestIdRef = useRef(0)
  const wasOpenRef = useRef(false)

  const loadSnapshot = () => {
    const requestId = ++requestIdRef.current
    return api
      .queue()
      .then((r) => {
        if (requestId !== requestIdRef.current) return
        setQueueState({ paused: r.paused, interruption: r.interruption })
        setBackfill(r.backfill)
        setJobs((prev) => {
          const next: Record<string, Job> = {}
          for (const j of r.jobs) next[j.id] = j
          return { ...next, ...prev }
        })
      })
      .catch(() => {})
      .finally(() => {
        if (requestId === requestIdRef.current) setLoading(false)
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
        setJobs((prev) => ({ ...prev, [data.id]: { ...prev[data.id], ...data } }))
      } else if (type === 'queue.state') {
        setQueueState({ paused: data.paused, interruption: data.interruption })
      } else if (type === 'playlist-following.backfill') {
        setBackfill(data)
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

  const value = useMemo<QueueContextValue>(() => {
    const list = Object.values(jobs).sort(
      (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
    )
    // running first, then queued jobs in the order they will run
    const seq = (j: Job) => j.queueSeq ?? j.createdAt ?? 0
    const active = list
      .filter(isActiveJob)
      .sort((a, b) =>
        a.status !== b.status ? (a.status === 'running' ? -1 : 1) : seq(a) - seq(b),
      )

    // Pre-indexed O(1) maps so album/playlist/song cards never scan all 300+ jobs.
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
  }, [jobs, loading, backfill, queueState])

  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>
}

export function useQueue(): QueueContextValue {
  const ctx = useContext(QueueContext)
  if (!ctx) throw new Error('useQueue must be used within QueueProvider')
  return ctx
}
