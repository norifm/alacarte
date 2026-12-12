import type { ReactNode } from 'react'
import { MusicNote } from 'iconoir-react'

import { artworkSrcSet, artworkUrl } from '../api/client'
import { useCoverTint } from '../hooks/useCoverTint'

type Props = {
  artwork?: string | null
  title: string
  by: ReactNode
  details?: ReactNode
  caption: ReactNode
  children: ReactNode
}

export function ReleaseHeader({ artwork, title, by, details, caption, children }: Props) {
  useCoverTint(artwork)
  const src = artworkUrl(artwork, 600)
  return (
    <header className="release">
      <div className="plate release-cover">
        {src ? (
          <img
            src={src}
            srcSet={artworkSrcSet(artwork)}
            sizes="(max-width: 767px) min(260px, 70vw), 270px"
            alt=""
            className="h-full w-full object-cover"
            decoding="async"
            fetchPriority="high"
          />
        ) : (
          <MusicNote className="h-14 w-14" />
        )}
      </div>
      <div className="min-w-0 break-words md:pt-[70px]">
        <h1 className="text-[27px] leading-[1.15] md:text-[30px]">{title}</h1>
        <div className="mt-1 text-[17px] font-medium leading-tight text-quiet md:mt-0.5 md:text-xl md:text-ink">{by}</div>
        {details}
      </div>
      <div className="caption release-caption">{caption}</div>
      <div className="release-actions">{children}</div>
    </header>
  )
}
