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
} & QueueState

const QueueContext = createContext<QueueContextValue | null>(null)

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
      .filter((j) => j.status === 'queued' || j.status === 'running')
      .sort((a, b) =>
        a.status !== b.status ? (a.status === 'running' ? -1 : 1) : seq(a) - seq(b),
      )
    return {
      jobs: list,
      active,
      recent: list.filter((j) => j.status === 'done' || j.status === 'failed'),
      loading,
      backfill,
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
