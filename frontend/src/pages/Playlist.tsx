import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  Check,
  Hd as BadgeIcon,
  Download,
  MusicNote,
  Playlist as PlaylistIcon,
  PlaylistPlus as ListPlus,
  MinusCircle as ListX,
} from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import {
  api,
  type FollowedPlaylist,
  type LibraryPlaylistDetail,
  type Playlist,
  type PlaylistDetail,
  type PlaylistTrack,
  type QualityPreference,
} from '../api/client'
import { useDownloadQualityPrompt } from '../hooks/useDownloadQualityPrompt'
import { useQueue } from '../hooks/useQueue'
import { useFollowingLiveState } from '../hooks/useFollowingLiveState'
import { useAppSettings } from '../hooks/useAppSettings'
import { useSort } from '../hooks/useSort'
import { AdmChip } from '../components/AdmChip'
import { Empty } from '../components/Empty'
import { ListRow, RowArt } from '../components/ListRow'
import { ResolvedMediaLink } from '../components/ResolvedMediaLink'
import { SortButton } from '../components/SortButton'
import { cx } from '../lib/cx'
import { formatDuration, formatPercent, totalDuration } from '../lib/format'
import { sortItems, type SortFields, type SortOption } from '../lib/sort'
import { getViewCache, isViewFresh, known, setViewCache } from '../lib/viewCache'
import { BodySketch, JobProgress, ReleaseHeader, ReleaseSketch } from '../components/ReleaseHeader'
import { Button } from '../components/Button'
import { LoadFailed, Messages } from '../components/Messages'
import { Modal } from '../components/Modal'
import { QualityPicker } from '../components/QualityPicker'

type AnyPlaylist =
  | (PlaylistDetail & { libraryId?: undefined; isUserCreated?: undefined; undownloadableCount?: undefined })
  | (LibraryPlaylistDetail & { url?: undefined; lastModifiedDate?: undefined })

// A track and its number in the playlist, which it keeps in every order.
type Row = { track: PlaylistTrack; number: number }

const SORT_FIELDS: SortFields<Row> = {
  title: { kind: 'text', of: ({ track }) => track.name },
  artist: { kind: 'text', of: ({ track }) => track.artistName },
  album: { kind: 'text', of: ({ track }) => track.albumName },
  released: { kind: 'date', of: ({ track }) => track.releaseDate },
  length: { kind: 'length', of: ({ track }) => track.durationMs || null },
}

export function PlaylistPage() {
  const { t } = useTranslation()
  const params = useParams<{ id?: string; libraryId?: string }>()
  const libraryId = params.libraryId || null
  const catalogId = libraryId ? null : params.id || null
  const pageId = libraryId || catalogId
  const playlistCacheKey = libraryId
    ? `libraryPlaylist:${libraryId}`
    : catalogId
      ? `playlist:${catalogId}`
      : ''
  const [playlist, setPlaylist] = useState<AnyPlaylist | null>(() =>
    playlistCacheKey ? getViewCache<AnyPlaylist>(playlistCacheKey) : null,
  )
  // Until the playlist is read, what the card that opened it knew.
  const shown = playlist ?? known<Playlist & { isUserCreated?: boolean }>('playlist', pageId)
  const [error, setError] = useState<string | null>(null)
  const [tries, setTries] = useState(0)
  const [enqueueing, setEnqueueing] = useState(false)
  const [followed, setFollowed] = useState<FollowedPlaylist | null>(() =>
    pageId ? getViewCache<FollowedPlaylist | null>(`followedPlaylist:${pageId}`) : null,
  )
  const [followModalOpen, setFollowModalOpen] = useState(false)
  const [unfollowModalOpen, setUnfollowModalOpen] = useState(false)
  const [followSubmitting, setFollowSubmitting] = useState(false)
  const [followQueuedCount, setFollowQueuedCount] = useState(0)
  const [followBanner, setFollowBanner] = useState<null | 'followed' | 'unfollowed'>(null)
  const [followQuality, setFollowQuality] = useState<QualityPreference>('flac')
  const { active, recent, getPlaylistJob, getSongJob } = useQueue()
  const { chooseDownloadQuality, qualityPrompt } = useDownloadQualityPrompt()
  const { playlistFollowingState } = useFollowingLiveState()
  const appSettings = useAppSettings()
  const sortOptions: SortOption[] = [
    { key: 'playlist', label: t('sort.playlistOrder'), dir: null },
    { key: 'title', label: t('sort.title'), dir: 'up' },
    { key: 'artist', label: t('sort.artist'), dir: 'up' },
    { key: 'album', label: t('sort.album'), dir: 'up' },
    { key: 'released', label: t('sort.released'), dir: 'down', kind: 'date' },
    { key: 'length', label: t('sort.length'), dir: 'down', kind: 'length' },
  ]
  const [sort, setSort] = useSort(`playlist:${pageId}`, sortOptions)
  const rows = useMemo(() => {
    const numbered = (playlist?.tracks ?? []).map((track, i) => ({ track, number: i + 1 }))
    return sortItems<Row>(numbered, sort, SORT_FIELDS, ({ track }) => track.name)
  }, [playlist, sort])

  useEffect(() => {
    if (!pageId) return
    const key = `followedPlaylist:${pageId}`
    const cached = getViewCache<FollowedPlaylist | null>(key)
    if (cached !== null) setFollowed(cached)
    let cancelled = false
    api
      .followedPlaylist(pageId)
      .then((r) => {
        setViewCache(key, r.playlist)
        if (!cancelled) setFollowed(r.playlist)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [pageId])

  const livePlaylistState = followed
    ? playlistFollowingState[followed.id]
    : pageId
      ? playlistFollowingState[pageId]
      : undefined
  useEffect(() => {
    if (livePlaylistState?.unfollowed) setFollowed(null)
  }, [livePlaylistState?.unfollowed])

  // A failed retry does not undo an earlier finished download.
  const existingPlaylistJob = useMemo(
    () =>
      getPlaylistJob(catalogId, libraryId) ||
      recent.find(
        (j) =>
          j.kind === 'playlist' &&
          j.status === 'done' &&
          ((libraryId && j.libraryPlaylistId === libraryId) || (catalogId && j.playlistId === catalogId)),
      ),
    [getPlaylistJob, recent, catalogId, libraryId],
  )

  useEffect(() => {
    let cancelled = false
    if (!libraryId && !catalogId) return
    const key = libraryId ? `libraryPlaylist:${libraryId}` : `playlist:${catalogId}`
    const cached = getViewCache<AnyPlaylist>(key)
    if (cached) {
      setPlaylist(cached)
      if (isViewFresh(key)) return
    } else {
      setPlaylist(null)
    }
    setError(null)
    const loader = libraryId ? api.libraryPlaylist(libraryId) : api.playlist(catalogId!)
    loader
      .then((r) => {
        setViewCache(key, r.playlist as AnyPlaylist)
        if (!cancelled) setPlaylist(r.playlist as AnyPlaylist)
      })
      .catch((err) => {
        if (!cancelled && !cached) setError(err.message || t('playlist.failedToLoad'))
      })
    return () => {
      cancelled = true
    }
  }, [catalogId, libraryId, tries])


  const activePlaylistTrackJobs = useMemo(() => {
    if (!playlist?.tracks?.length) return []
    const trackIds = new Set(playlist.tracks.map((track) => track.id))
    return active.filter((j) => j.kind === 'song' && j.songId && trackIds.has(j.songId))
  }, [active, playlist])

  const onDownload = async () => {
    if (!playlist) return
    setEnqueueing(true)
    try {
      const quality = await chooseDownloadQuality()
      if (quality === false) return
      if (libraryId) {
        await api.enqueueLibraryPlaylist(libraryId, undefined, quality)
      } else if (catalogId) {
        await api.enqueuePlaylist(catalogId, undefined, quality)
      }
    } catch (err: any) {
      setError(err?.message || t('playlist.enqueueFailed'))
    } finally {
      setEnqueueing(false)
    }
  }

  const isLibraryMode = Boolean(libraryId)

  const openFollowModal = () => {
    setFollowQuality(appSettings?.quality || 'flac')
    setFollowModalOpen(true)
  }

  const submitFollow = async (downloadNow: boolean) => {
    if (!pageId) return
    setFollowSubmitting(true)
    setFollowModalOpen(false)
    try {
      const quality = appSettings?.promptForDownloadQuality
        ? followQuality
        : undefined
      const result = libraryId
        ? await api.followLibraryPlaylist(libraryId, downloadNow, quality)
        : await api.followCatalogPlaylist(catalogId!, downloadNow, quality)
      setFollowed(result.playlist)
      setViewCache(`followedPlaylist:${pageId}`, result.playlist)
      setFollowBanner('followed')
      setFollowQueuedCount(downloadNow ? result.queued : 0)
    } catch (err: any) {
      setError(err?.message || t('playlist.failedToFollow'))
    } finally {
      setFollowSubmitting(false)
    }
  }

  const submitUnfollow = async () => {
    if (!followed) return
    setFollowSubmitting(true)
    try {
      await api.unfollowPlaylist(followed.id)
      setFollowed(null)
      setViewCache(`followedPlaylist:${pageId}`, null)
      setUnfollowModalOpen(false)
      setFollowBanner('unfollowed')
    } catch (err: any) {
      setError(err?.message || t('playlist.failedToUnfollow'))
    } finally {
      setFollowSubmitting(false)
    }
  }

  const undownloadable = isLibraryMode
    ? (playlist as LibraryPlaylistDetail | null)?.undownloadableCount || 0
    : 0
  const underWay = existingPlaylistJob?.status === 'queued' || existingPlaylistJob?.status === 'running'
  const downloadable = isLibraryMode
    ? Boolean((playlist as LibraryPlaylistDetail | null)?.downloadable)
    : true

  return (
    <div className="w-full">
      <Messages
        of={[
          followBanner && {
            key: followBanner,
            text:
              followBanner === 'unfollowed' ? (
                t('playlist.unfollowedBanner')
              ) : (
                <>
                  {t('playlist.followedBanner')}{' '}
                  {followQueuedCount > 0 && t('playlist.queuedTracksForDownload', { count: followQueuedCount })}{' '}
                  <Link to="/following">{t('playlist.openFollowing')}</Link>
                </>
              ),
            onDismiss: () => setFollowBanner(null),
          },
          error && playlist && { key: 'error', text: error, onDismiss: () => setError(null), bad: true },
        ]}
      />
      {error && !playlist && <LoadFailed why={error} onRetry={() => setTries(tries + 1)} />}
      {!error && !shown && <ReleaseSketch kind="rows" />}

      {shown && !(error && !playlist) && (
        <>
          <ReleaseHeader
            artwork={shown.artworkTemplate}
            fallback={<PlaylistIcon />}
            title={shown.name}
            pending={!playlist}
            by={
              shown.isUserCreated ? null : 'curatorId' in shown && shown.curatorId ? (
                <Link to={`/curator/${shown.curatorId}`}>{shown.curatorName}</Link>
              ) : (
                shown.curatorName
              )
            }
            note={shown.description}
            caption={
              playlist &&
                [
                  t('playlist.trackCount', { count: playlist.trackCount || playlist.tracks.length }),
                  totalDuration(playlist.tracks),
                  playlist.hasHiRes ? t('playlist.hiResLossless') : playlist.hasLossless ? t('playlist.lossless') : null,
                  playlist.hasAtmos ? t('playlist.dolbyAtmos') : null,
                  undownloadable > 0 && t('playlist.notOnAppleMusic', { count: undownloadable }),
                ]
                  .filter(Boolean)
                  .join(' · ')
            }
            status={
              underWay && existingPlaylistJob ? (
                <JobProgress job={existingPlaylistJob} />
              ) : (
                activePlaylistTrackJobs.length > 0 && t('playlist.tracksDownloading', { count: activePlaylistTrackJobs.length })
              )
            }
            tools={
              <button
                type="button"
                className="pill plain"
                onClick={followed ? () => setUnfollowModalOpen(true) : openFollowModal}
                disabled={followSubmitting}
              >
                {followed ? <ListX className="text-accent" /> : <ListPlus />}
                {followed ? t('playlist.unfollow') : t('playlist.follow')}
              </button>
            }
          >
            <button
              type="button"
              className={cx('pill', underWay && 'filling')}
              style={{ '--done': formatPercent(existingPlaylistJob?.progress) } as React.CSSProperties}
              onClick={onDownload}
              disabled={
                !playlist || enqueueing || !downloadable || (existingPlaylistJob && existingPlaylistJob.status !== 'failed')
              }
            >
              {existingPlaylistJob?.status === 'done' ? <Check /> : <Download />}
              {existingPlaylistJob?.status === 'done'
                ? t('playlist.alreadyImported')
                : existingPlaylistJob?.status === 'queued'
                  ? t('playlist.queued')
                  : existingPlaylistJob?.status === 'running'
                    ? t('playlist.downloading')
                    : playlist && !downloadable
                      ? t('playlist.noDownloadableTracks')
                      : t('playlist.downloadPlaylist')}
            </button>
          </ReleaseHeader>
          {!playlist && <BodySketch kind="rows" />}
          {playlist && rows.length === 0 && <Empty icon={MusicNote} title={t('playlist.noTracks')} />}
          {rows.length > 1 && (
            <div className="list-bar">
              <SortButton value={sort} options={sortOptions} onChange={setSort} />
            </div>
          )}
          {rows.length > 0 && (
            <div className="list-heads" aria-hidden>
              <span className="words">
                <span>{t('playlist.title')}</span>
                <span>{t('playlist.artist')}</span>
                <span>{t('sort.album')}</span>
              </span>
              <span className="end">{t('sort.length')}</span>
            </div>
          )}
          <div className="rows songs">
            {rows.map(({ track, number }) => {
              const job = getSongJob(track.id, false)
              const missing = 'downloadable' in track && track.downloadable === false
              return (
                <div key={number} className={cx(missing && 'opacity-50')}>
                  <ListRow
                    art={<RowArt artwork={track.artworkTemplate} fallback={<MusicNote />} />}
                    title={
                      <>
                        {track.name}
                        {track.isAppleDigitalMaster && <AdmChip />}
                      </>
                    }
                    by={
                      <ResolvedMediaLink kind="artist" artistId={track.artistId} artistName={track.artistName}>
                        {track.artistName}
                      </ResolvedMediaLink>
                    }
                    more={track.albumName}
                    end={
                      <>
                        {track.hasHiRes && <BadgeIcon className="h-[15px] w-[15px]" role="img" aria-label={t('playlist.hiRes')} />}
                        <span className="len">
                          {!job
                            ? formatDuration(track.durationMs)
                            : job.status === 'running'
                              ? formatPercent(job.progress)
                              : t('playlist.queued')}
                        </span>
                      </>
                    }
                  />
                </div>
              )
            })}
          </div>
        </>
      )}
      {qualityPrompt}
      <Modal
        open={followModalOpen}
        onClose={() => setFollowModalOpen(false)}
        title={t('playlist.followPlaylist')}
        actions={
          <>
            <Button onClick={() => setFollowModalOpen(false)}>{t('playlist.cancel')}</Button>
            <Button onClick={() => submitFollow(false)}>{t('playlist.futureAdditionsOnly')}</Button>
            <Button onClick={() => submitFollow(true)}>{t('playlist.downloadExistingTracks')}</Button>
          </>
        }
      >
        <p>{t('playlist.followModalDescription')}</p>
        {appSettings?.promptForDownloadQuality && (
          <>
            <div>
              <h3 className="font-medium">{t('playlist.downloadQuality')}</h3>
              <p className="text-quiet">{t('playlist.appliesIfDownloadNow')}</p>
            </div>
            <QualityPicker value={followQuality} onChange={setFollowQuality} />
          </>
        )}
      </Modal>
      <Modal
        open={unfollowModalOpen}
        onClose={() => setUnfollowModalOpen(false)}
        title={t('playlist.unfollowPlaylist')}
        actions={
          <>
            <Button onClick={() => setUnfollowModalOpen(false)} disabled={followSubmitting}>
              {t('playlist.cancel')}
            </Button>
            <Button onClick={submitUnfollow} disabled={followSubmitting}>
              {t('playlist.unfollow')}
            </Button>
          </>
        }
      >
        <p>{t('playlist.unfollowModalDescription')}</p>
      </Modal>
    </div>
  )
}
