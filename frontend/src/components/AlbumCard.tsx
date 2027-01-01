import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { MusicNote } from 'iconoir-react'

import { api, type Album } from '../api/client'
import { stripYear } from '../lib/format'
import { prefetchRoute } from '../lib/prefetch'
import { know } from '../lib/viewCache'
import { useAppSettings } from '../hooks/useAppSettings'
import { useDownloadQualityPrompt } from '../hooks/useDownloadQualityPrompt'
import { useLibraryPresence } from '../hooks/useLibraryPresence'
import { useAlbumJob } from '../hooks/useQueue'
import { CoverCard, LibraryMark, PartialMark } from './CoverCard'
import { DownloadButton } from './DownloadButton'
import { ResolvedMediaLink } from './ResolvedMediaLink'

type Props = {
  album: Album
  alreadyInLibrary?: boolean
  hideArtist?: boolean
  /** When it came out, before the artist and in place of the year. */
  when?: string
}

export const AlbumCard = memo(function AlbumCard({ album, alreadyInLibrary = false, hideArtist = false, when }: Props) {
  const { t } = useTranslation()
  const { ready, isAlbumInLibrary, verifyAlbumPresence, getAlbumTrackPresence } = useLibraryPresence()
  const appSettings = useAppSettings()
  const { chooseDownloadQuality, qualityPrompt } = useDownloadQualityPrompt()
  const showRatingBadge =
    appSettings?.explicitFilter === 'both' &&
    (album.contentRating === 'explicit' || album.contentRating === 'clean')
  const trackPresence = getAlbumTrackPresence(album.id)
  const partial = Boolean(
    trackPresence &&
      trackPresence.expected > 0 &&
      trackPresence.present > 0 &&
      trackPresence.present < trackPresence.expected,
  )
  const fullByTracks = Boolean(trackPresence?.complete)
  const blocked = alreadyInLibrary || fullByTracks || (!trackPresence && isAlbumInLibrary(album))
  const matching = useAlbumJob(album.id, blocked)
  const count = { present: trackPresence?.present || 0, expected: trackPresence?.expected || 0 }
  return (
    <CoverCard
      to={`/album/${album.id}`}
      onPreload={() => prefetchRoute('/album/')}
      onOpen={() => know('album', album.id, album)}
      artwork={album.artworkTemplate}
      fallback={<MusicNote className="h-[34%] w-[34%]" />}
      name={stripYear(album.name)}
      tag={
        showRatingBadge && (
          <span
            title={t(`albumCard.${album.contentRating}`)}
            aria-label={t(`albumCard.${album.contentRating}`)}
            className="shrink-0 rounded border border-[var(--outline)] px-1 py-px text-[9px] font-semibold uppercase leading-none tracking-wider text-quiet"
          >
            {album.contentRating === 'explicit' ? 'E' : t('albumCard.clean')}
          </span>
        )
      }
      mark={
        blocked ? (
          <LibraryMark label={t('albumCard.inLibrary')} />
        ) : partial ? (
          <PartialMark label={t('albumCard.tracksDownloaded', count)} {...count} />
        ) : null
      }
      line={
        <>
          {when && (hideArtist ? when : `${when} · `)}
          {!hideArtist && (
            <ResolvedMediaLink
              kind="artist"
              artistId={album.artistId}
              artistName={album.artistName}
              className="transition-colors hover:text-white"
            >
              {album.artistName}
            </ResolvedMediaLink>
          )}
          {!when && album.year ? (hideArtist ? album.year : ` · ${album.year}`) : ''}
        </>
      }
      action={
        !blocked && (
          <>
            <DownloadButton
              job={matching}
              onStart={async () => {
                if (!ready && (await verifyAlbumPresence(album))) return false
                try {
                  const quality = await chooseDownloadQuality()
                  if (quality === false) return false
                  await api.enqueue(album.id, quality)
                  return true
                } catch (err: any) {
                  if (/already in library/i.test(String(err?.message || ''))) {
                    await verifyAlbumPresence(album)
                    return false
                  }
                  throw err
                }
              }}
              ariaLabel={t('albumCard.download', { name: album.name })}
              className="card-action"
            />
            {qualityPrompt}
          </>
        )
      }
    />
  )
})
