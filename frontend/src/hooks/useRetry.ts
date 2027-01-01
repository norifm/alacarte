import { useState } from 'react'

import { api, type Job } from '../api/client'

function again(job: Job): Promise<unknown> {
  if (job.kind === 'song' && job.songId) return api.enqueueSong(job.songId, job.albumId, undefined, job.quality)
  if (job.kind === 'playlist') {
    return job.playlistId
      ? api.enqueuePlaylist(job.playlistId, undefined, job.quality)
      : api.enqueueLibraryPlaylist(job.libraryPlaylistId || '', undefined, job.quality)
  }
  return api.enqueue(job.albumId, job.quality)
}

/** Queues downloads that went wrong once more. */
export function useRetry() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const retry = async (jobs: Job[]) => {
    setBusy(true)
    setError(null)
    for (const job of jobs) {
      try {
        await again(job)
      } catch (err: any) {
        setError(err?.message || job.albumTitle)
      }
    }
    setBusy(false)
  }
  return { retry, busy, error, dismiss: () => setError(null) }
}
