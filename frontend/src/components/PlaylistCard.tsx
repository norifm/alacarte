import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Playlist as PlaylistIcon } from 'iconoir-react'

import { api, type Playlist } from '../api/client'
import { prefetchRoute } from '../lib/prefetch'
import { know } from '../lib/viewCache'
import { useDownloadQualityPrompt } from '../hooks/useDownloadQualityPrompt'
import { useLibraryPresence } from '../hooks/useLibraryPresence'
import { usePlaylistJob } from '../hooks/useQueue'
import { CoverCard, LibraryMark } from './CoverCard'
import { DownloadButton } from './DownloadButton'

type Props = {
  playlist: Playlist
  href?: string
  libraryId?: string | null
  userCreatedBadge?: boolean
  /** On the curator's own page. */
  hideCurator?: boolean
}

export const PlaylistCard = memo(function PlaylistCard({ playlist, href, libraryId = null, userCreatedBadge = false, hideCurator = false }: Props) {
  const { t } = useTranslation()
  const { ready, isPlaylistInLibrary, verifyPlaylistPresence } = useLibraryPresence()
  const { chooseDownloadQuality, qualityPrompt } = useDownloadQualityPrompt()
  const presenceLookup = libraryId ? { id: libraryId } : playlist
  const blocked = isPlaylistInLibrary(presenceLookup)
  const matching = usePlaylistJob(playlist.id, libraryId, blocked)

  return (
    <CoverCard
      to={href || `/playlist/${playlist.id}`}
      onPreload={() => prefetchRoute('/playlist/')}
      onOpen={() => know('playlist', libraryId || playlist.id, { ...playlist, isUserCreated: userCreatedBadge })}
      artwork={playlist.artworkTemplate}
      fallback={<PlaylistIcon className="h-[34%] w-[34%]" />}
      name={playlist.name}
      mark={blocked && <LibraryMark label={t('playlistCard.inLibrary')} />}
      line={[
        userCreatedBadge ? t('playlistCard.yours') : !hideCurator && playlist.curatorName,
        typeof playlist.trackCount === 'number' && t('playlistCard.trackCount', { count: playlist.trackCount }),
      ]
        .filter(Boolean)
        .join(' · ')}
      action={
        !blocked && (
          <>
            <DownloadButton
              job={matching}
              onStart={async () => {
                if (!ready && (await verifyPlaylistPresence(presenceLookup))) return false
                try {
                  const quality = await chooseDownloadQuality()
                  if (quality === false) return false
                  if (libraryId) {
                    await api.enqueueLibraryPlaylist(libraryId, undefined, quality)
                  } else {
                    await api.enqueuePlaylist(playlist.id, undefined, quality)
                  }
                  return true
                } catch (err: any) {
                  if (/already in library/i.test(String(err?.message || ''))) {
                    await verifyPlaylistPresence(presenceLookup)
                    return false
                  }
                  throw err
                }
              }}
              ariaLabel={t('playlistCard.download', { name: playlist.name })}
              className="card-action"
            />
            {qualityPrompt}
          </>
        )
      }
    />
  )
})
