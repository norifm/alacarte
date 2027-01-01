import type { ReactNode } from 'react'
import { MusicNote } from 'iconoir-react'

import { artworkSrcSet, artworkUrl } from '../api/client'
import { useCoverTint } from '../hooks/useCoverTint'
import { cx } from '../lib/cx'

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
      <div className={cx('plate release-cover', src && 'sleeve')}>
        {src ? (
          <img
            src={src}
            srcSet={artworkSrcSet(artwork)}
            sizes="(max-width: 767px) 100vw, 240px"
            alt=""
            className="absolute inset-0 h-full w-full object-cover md:static"
            decoding="async"
            fetchPriority="high"
          />
        ) : (
          <MusicNote className="h-14 w-14" />
        )}
      </div>
      <div className="release-words">
        <h1 className="text-[27px] leading-[1.15] md:text-[34px] md:leading-[1.45] md:tracking-[-0.5px]">{title}</h1>
        <div className="mt-1 text-[17px] font-medium leading-5 text-quiet md:text-xl md:leading-5 md:text-ink">{by}</div>
        {details}
      </div>
      <div className="caption release-caption">{caption}</div>
      <div className="release-actions">{children}</div>
    </header>
  )
}
