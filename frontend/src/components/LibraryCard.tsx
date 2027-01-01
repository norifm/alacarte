import { memo } from 'react'
import { MusicNote } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { libraryCoverUrl, type LibraryAlbum, type LibrarySingle } from '../api/client'
import { CoverCard } from './CoverCard'
import { ResolvedMediaLink } from './ResolvedMediaLink'

/** An album or single that is on the disk, with the cover it has there. */
export const LibraryCard = memo(function LibraryCard({ item }: { item: LibraryAlbum | LibrarySingle }) {
  const { t } = useTranslation()
  const album = 'albumName' in item
  const name = album ? item.title || item.albumName : item.songName
  return (
    <CoverCard
      find={{ artistId: item.artistId, artistName: item.artistName, albumName: name }}
      src={libraryCoverUrl(item, 300)}
      fallback={<MusicNote className="h-[34%] w-[34%]" />}
      name={name}
      line={
        <>
          <ResolvedMediaLink
            kind="artist"
            artistId={item.artistId}
            artistName={item.artistName}
            className="transition-colors hover:text-white"
          >
            {item.artistName}
          </ResolvedMediaLink>
          {album && ` · ${t('library.tracks', { count: item.trackCount })}`}
        </>
      }
    />
  )
})
