import { useState } from 'react'

import type { ReleaseScope } from '../api/client'
import type {
  FollowingArtistState,
  PlaylistFollowingState,
} from './useActivityFeed'
import { useEventStream } from './useEventStream'

// Lightweight SSE listener for follow counts without pulling in the full
// activity feed, terminal logs, or a duplicate /api/queue fetch.
export function useFollowingLiveState() {
  const [followingState, setFollowingState] = useState<
    Record<string, FollowingArtistState>
  >({})
  const [playlistFollowingState, setPlaylistFollowingState] = useState<
    Record<string, PlaylistFollowingState>
  >({})

  useEventStream((type, data) => {
    const now = Date.now()
    if (type === 'following.updated') {
      const event = data as {
        artistId?: string
        missingReleaseCount?: number
        totalReleaseCount?: number
        releaseScope?: ReleaseScope
        followed?: boolean
      }
      if (!event?.artistId) return
      const id = event.artistId
      setFollowingState((prev) => ({
        ...prev,
        [id]: {
          missingReleaseCount:
            typeof event.missingReleaseCount === 'number'
              ? event.missingReleaseCount
              : (prev[id]?.missingReleaseCount ?? 0),
          totalReleaseCount:
            typeof event.totalReleaseCount === 'number'
              ? event.totalReleaseCount
              : prev[id]?.totalReleaseCount,
          releaseScope: event.releaseScope || prev[id]?.releaseScope,
          unfollowed: event.followed === false,
          updatedAt: now,
        },
      }))
      return
    }
    if (type === 'playlist-following.updated') {
      const event = data as {
        playlistId?: string
        totalTrackCount?: number
        missingTrackCount?: number
        undownloadableTrackCount?: number
        followed?: boolean
      }
      if (!event?.playlistId) return
      const id = event.playlistId
      if (event.followed === false) {
        setPlaylistFollowingState((prev) => ({
          ...prev,
          [id]: {
            ...prev[id],
            unfollowed: true,
            updatedAt: now,
          },
        }))
        return
      }
      setPlaylistFollowingState((prev) => ({
        ...prev,
        [id]: {
          totalTrackCount:
            typeof event.totalTrackCount === 'number'
              ? event.totalTrackCount
              : prev[id]?.totalTrackCount,
          missingTrackCount:
            typeof event.missingTrackCount === 'number'
              ? event.missingTrackCount
              : prev[id]?.missingTrackCount,
          undownloadableTrackCount:
            typeof event.undownloadableTrackCount === 'number'
              ? event.undownloadableTrackCount
              : prev[id]?.undownloadableTrackCount,
          unfollowed: false,
          updatedAt: now,
        },
      }))
    }
  })

  return { followingState, playlistFollowingState }
}
