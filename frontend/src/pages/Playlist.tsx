import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Clock as Clock3,
  Hd as BadgeIcon,
  Download,
  Playlist as ListMusic,
  PlaylistPlus as ListPlus,
  MinusCircle as ListX,
  Xmark as X,
} from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import {
  api,
  type FollowedPlaylist,
  type LibraryPlaylistDetail,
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
import { Badge } from '../components/Badge'
import { ResolvedMediaLink } from '../components/ResolvedMediaLink'
import { SortButton } from '../components/SortButton'
import { formatPercent } from '../lib/format'
import { sortItems, type SortFields, type SortOption } from '../lib/sort'
import { getViewCache, isViewFresh, setViewCache } from '../lib/viewCache'
import { ReleaseHeader } from '../components/ReleaseHeader'
import { ProgressBar } from '../components/ProgressBar'
import { Button } from '../components/Button'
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

function formatDur(ms: number | undefined) {
  if (!ms || !Number.isFinite(ms)) return '—'
  const total = Math.floor(ms / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${s.toString().padStart(2, '0')}`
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
  const [error, setError] = useState<string | null>(null)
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
  const bannerTimersRef = useRef<number[]>([])

  const clearBannerTimers = () => {
    for (const t of bannerTimersRef.current) window.clearTimeout(t)
    bannerTimersRef.current = []
  }
  useEffect(() => clearBannerTimers, [])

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
  }, [catalogId, libraryId])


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
      if (downloadNow) {
        setFollowQueuedCount(result.queued)
      }
      clearBannerTimers()
      bannerTimersRef.current = [
        window.setTimeout(() => setFollowBanner(null), 6000),
        window.setTimeout(() => setFollowQueuedCount(0), 6000),
      ]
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
      setFollowQueuedCount(0)
      clearBannerTimers()
      bannerTimersRef.current = [
        window.setTimeout(() => setFollowBanner(null), 6000),
      ]
    } catch (err: any) {
      setError(err?.message || t('playlist.failedToUnfollow'))
    } finally {
      setFollowSubmitting(false)
    }
  }

  const undownloadable = isLibraryMode
    ? (playlist as LibraryPlaylistDetail | null)?.undownloadableCount || 0
    : 0
  const isUserCreated = isLibraryMode
    ? Boolean((playlist as LibraryPlaylistDetail | null)?.isUserCreated)
    : false
  const downloadable = isLibraryMode
    ? Boolean((playlist as LibraryPlaylistDetail | null)?.downloadable)
    : true

  return (
    <div className="w-full">
      {error && <Badge variant="bad">{error}</Badge>}

      <div className="messages">
      <AnimatePresence>
        {(followBanner || followQueuedCount > 0) && (
          <motion.div
            key="follow-banner"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="message"
          >
            <div>
              {followBanner === 'unfollowed'
                ? t('playlist.unfollowedBanner')
                : t('playlist.followedBanner')}{' '}
              {followQueuedCount > 0 && (
                <>
                  {t('playlist.queuedTracksForDownload', { count: followQueuedCount })}{' '}
                </>
              )}
              {followBanner !== 'unfollowed' && (
                <Link
                  to="/following"
                >
                  {t('playlist.openFollowing')}
                </Link>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setFollowBanner(null)
                setFollowQueuedCount(0)
              }}
              aria-label={t('playlist.dismiss')}
              className="glyph h-9 w-9"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
      </div>

      {playlist && (
        <>
          <ReleaseHeader
            artwork={playlist.artworkTemplate}
            title={playlist.name}
            by={playlist.curatorName}
            details={playlist.description && (
              <p className="mt-1 line-clamp-3 text-[13px] text-quiet">{playlist.description}</p>
            )}
            caption={
              <span>
                {[
                  isUserCreated ? t('playlist.yourPlaylist') : t('playlist.playlist'),
                  playlist.trackCount ? t('playlist.trackCount', { count: playlist.trackCount }) : null,
                  playlist.hasHiRes ? t('playlist.hiResLossless') : playlist.hasLossless ? t('playlist.lossless') : null,
                  playlist.hasAtmos ? t('playlist.dolbyAtmos') : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                {undownloadable > 0 && (
                  <span className="text-amber-500">
                    {' · '}
                    {t('playlist.notOnAppleMusic', { count: undownloadable })}
                  </span>
                )}
              </span>
            }
          >
            {(existingPlaylistJob?.status === 'queued' ||
              existingPlaylistJob?.status === 'running') && (
              <div className="mt-3">
                <ProgressBar
                  value={existingPlaylistJob.progress}
                  label={`${formatPercent(existingPlaylistJob.progress)} · ${existingPlaylistJob.message || existingPlaylistJob.status}`}
                />
              </div>
            )}
            <div className="flex flex-wrap justify-center gap-2.5 md:justify-start md:gap-1.5">
              <Button
                variant="primary"
                onClick={onDownload}
                disabled={
                  enqueueing ||
                  !downloadable ||
                  (existingPlaylistJob && existingPlaylistJob.status !== 'failed')
                }
                className="min-h-[46px] min-w-[180px] px-6 text-[15px]"
              >
                <Download />
                {existingPlaylistJob?.status === 'done'
                  ? t('playlist.alreadyImported')
                  : existingPlaylistJob?.status === 'queued'
                    ? t('playlist.queued')
                    : existingPlaylistJob?.status === 'running'
                      ? t('playlist.downloading')
                      : !downloadable
                        ? t('playlist.noDownloadableTracks')
                        : t('playlist.downloadPlaylist')}
              </Button>
              {followed ? (
                <Button
                  onClick={() => setUnfollowModalOpen(true)}
                  disabled={followSubmitting}
                  className="min-h-[46px] px-5 text-[15px]"
                >
                  <ListX className="text-accent" />
                  {t('playlist.unfollow')}
                </Button>
              ) : (
                <Button
                  onClick={openFollowModal}
                  disabled={followSubmitting}
                  className="min-h-[46px] px-5 text-[15px]"
                >
                  <ListPlus />
                  {t('playlist.follow')}
                </Button>
              )}
            </div>
            {activePlaylistTrackJobs.length > 0 && (
              <div className="mt-3 text-[13px] text-quiet">
                {t('playlist.tracksDownloading', { count: activePlaylistTrackJobs.length })}
              </div>
            )}
          </ReleaseHeader>
          {rows.length > 1 && (
            <div className="list-bar">
              <SortButton value={sort} options={sortOptions} onChange={setSort} />
            </div>
          )}
          <div className="track-columns min-h-7 text-xs font-semibold text-quiet">
            <div className="text-right">#</div>
            <div>{t('playlist.title')}</div>
            <div className="hidden md:block">{t('playlist.artist')}</div>
            <div className="text-right"><Clock3 className="inline h-3.5 w-3.5" /></div>
          </div>
          <div className="rows">
            {rows.map(({ track, number }) => {
              const matchingJob = getSongJob(track.id, false)
              return (
                <div
                  key={number}
                  className="track-row"
                >
                  <div className="text-right text-[13px] text-quiet tabular-nums">{number}</div>
                  <div className="min-w-0">
                    <div className="truncate text-base leading-[21px] md:text-[13px] md:leading-[17px]">
                      {track.name}
                      {track.hasHiRes && (
                        <BadgeIcon className="ml-1.5 inline h-3.5 w-3.5 text-quiet" aria-label={t('playlist.hiRes')} />
                      )}
                      {track.isAppleDigitalMaster && <AdmChip />}
                    </div>
                    <div className="truncate text-[13px] text-quiet md:hidden">
                      <ResolvedMediaLink
                        kind="artist"
                        artistId={track.artistId}
                        artistName={track.artistName}
                        className="transition-colors hover:text-white"
                      >
                        {track.artistName}
                      </ResolvedMediaLink>
                      {track.albumName && ` · ${track.albumName}`}
                    </div>
                  </div>
                  <div className="hidden truncate text-quiet md:block">
                    <ResolvedMediaLink
                      kind="artist"
                      artistId={track.artistId}
                      artistName={track.artistName}
                      className="transition-colors hover:text-white"
                    >
                      {track.artistName}
                    </ResolvedMediaLink>
                  </div>
                  <div className="flex items-center justify-end gap-1.5 text-right text-[13px] text-quiet tabular-nums">
                    {matchingJob && (
                      <span className="text-[11px] font-semibold text-quiet">
                        {matchingJob.status === 'running'
                          ? `${formatPercent(matchingJob.progress)}`
                          : t('playlist.queued')}
                      </span>
                    )}
                    {formatDur(track.durationMs)}
                  </div>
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
        label={t('playlist.followPlaylist')}
        placement="center"
        className="!max-w-[40rem]"
      >
        <div className="p-[var(--pad-dialog)]">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center text-quiet">
              <ListMusic className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-quiet">
                {t('playlist.followPlaylist')}
              </div>
              <h2 className="mt-1 text-[19px] font-semibold leading-[26px] md:text-[17px] md:leading-[22px]">
                {playlist?.name || t('playlist.playlist')}
              </h2>
              <p className="mt-2 text-sm text-quiet">
                {t('playlist.followModalDescription')}
              </p>
            </div>
          </div>
          {appSettings?.promptForDownloadQuality && (
            <div className="mt-5">
              <div className="mb-3">
                <div className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-quiet">
                  {t('playlist.downloadQuality')}
                </div>
                <div className="mt-1 text-sm text-quiet">
                  {t('playlist.appliesIfDownloadNow')}
                </div>
              </div>
              <QualityPicker value={followQuality} onChange={setFollowQuality} />
            </div>
          )}
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              onClick={() => setFollowModalOpen(false)}
              disabled={followSubmitting}
              variant="ghost"
            >
              {t('playlist.cancel')}
            </Button>
            <Button
              onClick={() => submitFollow(false)}
              disabled={followSubmitting}
            >
              {t('playlist.futureAdditionsOnly')}
            </Button>
            <Button
              variant="primary"
              onClick={() => submitFollow(true)}
              disabled={followSubmitting}
            >
              {t('playlist.downloadExistingTracks')}
            </Button>
          </div>
        </div>
      </Modal>
      <Modal
        open={unfollowModalOpen}
        onClose={() => setUnfollowModalOpen(false)}
        label={t('playlist.unfollowPlaylist')}
        placement="center"
        className="!max-w-[36rem]"
      >
        <div className="p-[var(--pad-dialog)]">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center text-quiet">
              <ListX className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-quiet">
                {t('playlist.unfollowPlaylist')}
              </div>
              <h2 className="mt-1 text-[19px] font-semibold leading-[26px] md:text-[17px] md:leading-[22px]">
                {playlist?.name || t('playlist.playlist')}
              </h2>
              <p className="mt-2 text-sm text-quiet">
                {t('playlist.unfollowModalDescription')}
              </p>
            </div>
          </div>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              onClick={() => setUnfollowModalOpen(false)}
              disabled={followSubmitting}
              variant="ghost"
            >
              {t('playlist.cancel')}
            </Button>
            <Button
              onClick={submitUnfollow}
              disabled={followSubmitting}
              variant="ghost" className="!text-rose-500"
            >
              <ListX className="h-4 w-4" />
              {t('playlist.unfollow')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
