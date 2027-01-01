import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Download, Hd as BadgeIcon, Check } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import {
  api,
  type Album,
  type AlbumDetail,
  type Job,
  type QualityGroup,
  type QualityPreference,
} from '../api/client'
import { useLibraryPresence } from '../hooks/useLibraryPresence'
import { useDownloadQualityPrompt } from '../hooks/useDownloadQualityPrompt'
import { useQueue } from '../hooks/useQueue'
import { useAppSettings } from '../hooks/useAppSettings'
import { AdmChip, admDescription } from '../components/AdmChip'
import { LoadFailed, Messages } from '../components/Messages'
import { DownloadButton } from '../components/DownloadButton'
import { ResolvedMediaLink } from '../components/ResolvedMediaLink'
import { formatDuration, formatPercent, stripYear, totalDuration } from '../lib/format'
import { getViewCache, isViewFresh, known, setViewCache } from '../lib/viewCache'
import { BodySketch, JobProgress, ReleaseHeader, ReleaseSketch } from '../components/ReleaseHeader'
import { cx } from '../lib/cx'

type Credited = Album & Pick<AlbumDetail, 'artists'>

const artistId = (album: Credited) => album.artistId || album.artists?.[0]?.id || null

// An album's artist, or each of its artists where there are several: "A, B & C" with a link on every name.
function Artists({ of: album }: { of: Credited }) {
  const named = (album.artists ?? []).filter((a) => a.name && album.artistName.includes(a.name))
  const split = named.length > 1 ? named : [{ id: artistId(album), name: album.artistName }]
  let rest = album.artistName
  return (
    <>
      {split.map((a) => {
        const at = rest.indexOf(a.name!)
        if (at < 0) return null
        const before = rest.slice(0, at)
        rest = rest.slice(at + a.name!.length)
        return (
          <span key={a.id ?? a.name}>
            {before}
            <ResolvedMediaLink kind="artist" artistId={a.id} artistName={a.name}>
              {a.name}
            </ResolvedMediaLink>
          </span>
        )
      })}
      {rest}
    </>
  )
}

export function AlbumPage() {
  const { t, i18n } = useTranslation()
  const { id } = useParams<{ id: string }>()
  const [album, setAlbum] = useState<AlbumDetail | null>(() =>
    id ? getViewCache<AlbumDetail>(`album:${id}`) : null,
  )
  // Until the album is read, what the card that opened it knew.
  const shown = album ?? known<Album>('album', id)
  const [error, setError] = useState<string | null>(null)
  const [tries, setTries] = useState(0)
  const [enqueueing, setEnqueueing] = useState(false)
  const {
    ready,
    isAlbumInLibrary,
    verifyAlbumPresence,
    verifyAlbumTracksPresence,
    getAlbumTrackPresence,
    getAlbumVersionGroups,
  } = useLibraryPresence()
  const { getAlbumJob, getSongJob } = useQueue()
  const appSettings = useAppSettings()
  const { chooseDownloadQuality, qualityPrompt } = useDownloadQualityPrompt()

  const trackPresence = album ? getAlbumTrackPresence(album.id) : null
  const presentCount = trackPresence?.present ?? 0
  const expectedCount = trackPresence?.expected ?? album?.trackCount ?? album?.tracks?.length ?? 0
  const allPresent = trackPresence ? trackPresence.complete : false
  const partialState = trackPresence
    ? presentCount > 0 && presentCount < expectedCount
    : false
  // Tracks of a pre-release album that are not out yet cannot be filled in.
  const unreleasedMissing = (album?.tracks || []).filter(
    (tr) => tr.released === false && !trackPresence?.tracks?.[tr.id],
  ).length
  const missingCount = Math.max(0, expectedCount - presentCount - unreleasedMissing)
  const releaseDay = album?.releaseDate
    ? new Date(`${String(album.releaseDate).slice(0, 10)}T00:00:00Z`).toLocaleDateString(i18n.language, {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      })
    : null
  const nothingOutYet = unreleasedMissing > 0 && missingCount === 0

  const existingJob: Job | undefined = useMemo(() => {
    if (!id) return undefined
    const activeOrDone = getAlbumJob(id, Boolean(album && isAlbumInLibrary(album)), 'album')
    return activeOrDone || undefined
  }, [getAlbumJob, id, album, isAlbumInLibrary])

  useEffect(() => {
    let cancelled = false
    if (!id) return
    const key = `album:${id}`
    const cached = getViewCache<AlbumDetail>(key)
    const verifyLoaded = (a: AlbumDetail, force: boolean) => {
      if (a?.tracks?.length) {
        void verifyAlbumTracksPresence(
          {
            id: a.id,
            artistName: a.artistName,
            name: a.name,
            upc: a.upc,
            tracks: a.tracks.map((tr) => ({ id: tr.id, name: tr.name, isrc: tr.isrc })),
          },
          force,
        )
      } else {
        void verifyAlbumPresence(a, force)
      }
    }
    if (cached) {
      setAlbum(cached)
      verifyLoaded(cached, true)
      if (isViewFresh(key)) return
    } else {
      setAlbum(null)
    }
    setError(null)
    api
      .album(id)
      .then((r) => {
        setViewCache(key, r.album)
        if (!cancelled) {
          setAlbum(r.album)
          verifyLoaded(r.album, true)
        }
      })
      .catch((err) => {
        if (!cancelled && !cached) {
          setError(err.message || t('album.loadError'))
        }
      })
    return () => {
      cancelled = true
    }
  }, [id, tries, verifyAlbumPresence, verifyAlbumTracksPresence])

  useEffect(() => {
    if (!album?.tracks?.length) return
    if (ready && !trackPresence) {
      void verifyAlbumTracksPresence(
        {
          id: album.id,
          artistName: album.artistName,
          name: album.name,
          upc: album.upc,
          tracks: album.tracks.map((tr) => ({ id: tr.id, name: tr.name, isrc: tr.isrc })),
        },
        false,
      )
    }
  }, [album, ready, trackPresence, verifyAlbumTracksPresence])

  const onDownload = async () => {
    if (!album) return
    setEnqueueing(true)
    try {
      if (!ready && (await verifyAlbumPresence(album))) return
      const quality = await chooseDownloadQuality()
      if (quality === false) return
      await api.enqueue(album.id, quality)
    } catch (err: any) {
      if (/already in library/i.test(String(err?.message || ''))) {
        await verifyAlbumPresence(album)
        return
      }
      setError(err?.message || t('album.enqueueFailed'))
    } finally {
      setEnqueueing(false)
    }
  }

  const alreadyInLibrary = allPresent || (!trackPresence && album ? isAlbumInLibrary(album) : false)
  const presentGroups = useMemo(
    () => (album && alreadyInLibrary ? getAlbumVersionGroups(album) : []),
    [album, alreadyInLibrary, getAlbumVersionGroups],
  )
  const missingVariants = useMemo(() => {
    if (!appSettings?.versionOptionsEnabled || !album || !alreadyInLibrary) return []
    const offered = appSettings.versionOptions || []
    const options: Array<{ group: QualityGroup; quality?: QualityPreference; label: string }> = []
    if (offered.includes('atmos') && album.hasAtmos && !presentGroups.includes('atmos')) {
      options.push({ group: 'atmos', quality: 'atmos', label: t('album.getAtmosVersion') })
    }
    if (offered.includes('lossless') && !presentGroups.includes('lossless') && (album.hasLossless ?? true)) {
      options.push({ group: 'lossless', quality: 'flac', label: t('album.getLosslessVersion') })
    }
    if (offered.includes('aac') && !presentGroups.includes('aac')) {
      options.push({ group: 'aac', quality: 'aac', label: t('album.getAacVersion') })
    }
    return options
  }, [album, alreadyInLibrary, presentGroups, appSettings, t])
  const [variantEnqueueing, setVariantEnqueueing] = useState<string | null>(null)

  const onVariantDownload = async (label: string, run: () => Promise<unknown>) => {
    setVariantEnqueueing(label)
    try {
      await run()
    } catch (err: any) {
      if (!/already in library/i.test(String(err?.message || ''))) {
        setError(err?.message || t('album.enqueueFailed'))
      }
      await verifyAlbumPresence(album)
    } finally {
      setVariantEnqueueing(null)
    }
  }
  const downloadButtonLabel = enqueueing
    ? t('album.queueing')
    : alreadyInLibrary
    ? t('album.alreadyInLibrary')
    : existingJob?.status === 'done'
    ? t('album.alreadyImported')
    : existingJob?.status === 'queued'
    ? t('album.queued')
    : existingJob?.status === 'running'
    ? t('album.downloading')
    : nothingOutYet
    ? t('album.notOutYet', { date: releaseDay })
    : partialState && missingCount > 0
    ? t('album.fillMissingTracks', { count: missingCount })
    : t('album.download')

  const underWay = existingJob?.status === 'queued' || existingJob?.status === 'running'
  const discs = useMemo(() => {
    const numbers = [...new Set((album?.tracks ?? []).map((track) => track.discNumber ?? 1))]
    return numbers.map((disc) => ({ disc, tracks: album!.tracks.filter((track) => (track.discNumber ?? 1) === disc) }))
  }, [album])
  // What every song has is said once, in the header.
  const mixed = (trait: 'hasHiRes' | 'isAppleDigitalMaster') => !album?.tracks.every((track) => track[trait])
  // The header names the album's artist, so a row names only someone else.
  const bare = !album?.tracks.some((track) => track.artistName !== album.artistName)
  const caption = album
    ? [
        album.year,
        album.trackCount ? t('album.trackCount', { count: album.trackCount }) : null,
        totalDuration(album.tracks),
        album.hasHiRes ? t('album.hiResLossless') : album.hasLossless ? t('album.lossless') : null,
        album.hasAtmos ? t('album.dolbyAtmos') : null,
        album.contentRating === 'explicit' ? t('album.explicit') : album.contentRating === 'clean' ? t('album.clean') : null,
        album.isAppleDigitalMaster ? (
          <span key="adm" title={admDescription()}>
            {t('album.appleDigitalMaster')}
          </span>
        ) : null,
        album.genreNames.find((g) => g !== 'Music'),
      ].filter(Boolean)
    : []

  return (
    <div className="w-full">
      <Messages of={[error && album && { key: 'error', text: error, onDismiss: () => setError(null), bad: true }]} />
      {error && !album && <LoadFailed why={error} onRetry={() => setTries(tries + 1)} />}
      {!error && !shown && <ReleaseSketch kind="tracks" />}

      {shown && !(error && !album) && (
        <>
          <ReleaseHeader
            artwork={shown.artworkTemplate}
            title={stripYear(shown.name)}
            pending={!album}
            by={<Artists of={shown} />}
            caption={
              album &&
              caption.map((part, i) => (
                <span key={i}>
                  {i > 0 && ' · '}
                  {part}
                </span>
              ))
            }
            status={underWay && existingJob && <JobProgress job={existingJob} />}
          >
            <button
              type="button"
              className={cx('pill', underWay && 'filling')}
              style={{ '--done': formatPercent(existingJob?.progress) } as React.CSSProperties}
              onClick={onDownload}
              disabled={
                !album ||
                enqueueing || alreadyInLibrary || nothingOutYet || (existingJob && existingJob.status !== 'failed')
              }
            >
              {alreadyInLibrary ? <Check /> : <Download />}
              {downloadButtonLabel}
            </button>
            {missingVariants.map((option) => (
              <button
                key={option.group}
                type="button"
                className="pill quiet"
                onClick={() =>
                  onVariantDownload(option.label, async () => {
                    if (!ready && (await verifyAlbumPresence(album))) return
                    await api.enqueue(shown.id, option.quality)
                  })
                }
                disabled={variantEnqueueing === option.label || existingJob?.status === 'running'}
              >
                {variantEnqueueing === option.label ? t('album.queueing') : option.label}
              </button>
            ))}
          </ReleaseHeader>
          {!album && <BodySketch kind="tracks" count={shown.trackCount} />}
          {album && discs.map(({ disc, tracks }) => (
            <section key={disc} className={discs.length > 1 ? 'detail-section' : undefined}>
              {discs.length > 1 && (
                <div className="section-head">
                  <h2 className="section-title">{t('album.disc', { number: disc })}</h2>
                </div>
              )}
              <div className={cx('rows tracks', bare && 'bare')}>
                {tracks.map((track) => {
                  const have = Boolean(trackPresence?.tracks?.[track.id])
                  const notOut = track.released === false && !have
                  const job = have ? null : getSongJob(track.id, false)
                  return (
                    <div key={track.id} className="track group">
                      <div className="n">{track.trackNumber ?? '—'}</div>
                      <div className={cx('words min-w-0', notOut && 'opacity-50')}>
                        <div className="title">
                          <span className="truncate">{track.name}</span>
                          {track.hasHiRes && mixed('hasHiRes') && (
                            <BadgeIcon className="ml-1.5 h-3.5 w-3.5 shrink-0 text-quiet" role="img" aria-label={t('album.hiRes')} />
                          )}
                          {track.isAppleDigitalMaster && mixed('isAppleDigitalMaster') && <AdmChip className="shrink-0" />}
                        </div>
                        {track.artistName !== album.artistName && (
                          <div className="guests truncate">
                            <ResolvedMediaLink
                              kind="artist"
                              artistId={album.artists?.find((a) => a.name === track.artistName)?.id}
                              artistName={track.artistName}
                            >
                              {track.artistName}
                            </ResolvedMediaLink>
                          </div>
                        )}
                      </div>
                      <div className="end">
                        {have && (
                          <span className="have" role="img" aria-label={t('downloadButton.alreadyInLibrary')} data-hint="">
                            <Check />
                          </span>
                        )}
                        {notOut ? (
                          <span className="len" title={t('album.trackNotOutYet', { date: releaseDay })}>
                            {releaseDay}
                          </span>
                        ) : (
                          <span className="len">{formatDuration(track.durationMs)}</span>
                        )}
                        {/* The album's own download brings every song. */}
                        {!have && !notOut && (job || !underWay) && (
                          <DownloadButton
                            job={job}
                            size="sm"
                            ariaLabel={t('album.downloadTrack', { name: track.name })}
                            onStart={async () => {
                              try {
                                const quality = await chooseDownloadQuality()
                                if (quality === false) return false
                                await api.enqueueSong(track.id, album.id, undefined, quality)
                                return true
                              } catch (err: any) {
                                if (/already in library/i.test(String(err?.message || ''))) {
                                  await verifyAlbumTracksPresence(
                                    {
                                      id: album.id,
                                      artistName: album.artistName,
                                      name: album.name,
                                      tracks: album.tracks.map((x) => ({ id: x.id, name: x.name, isrc: x.isrc })),
                                    },
                                    true,
                                  )
                                  return false
                                }
                                throw err
                              }
                            }}
                          />
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
          {album?.recordLabel && (
            <div className="caption mt-5">
              {album.recordLabel}
              {album.copyright ? ` · ${album.copyright}` : ''}
            </div>
          )}
        </>
      )}
      {qualityPrompt}
    </div>
  )
}
