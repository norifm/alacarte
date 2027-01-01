import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Check } from 'iconoir-react'

import { artworkSrcSet, artworkUrl } from '../api/client'
import { Picture } from './ListRow'
import { ResolvedMediaLink } from './ResolvedMediaLink'

type Props = {
  to?: string
  /** In place of `to`, for one whose page has to be looked up. */
  find?: { artistId?: string | null; artistName: string; albumName: string }
  artwork?: string | null
  /** In place of `artwork`: a picture of one size. */
  src?: string | null
  /** On the cover. */
  over?: ReactNode
  /** The glyph on the plate of one without a picture. */
  fallback: ReactNode
  name: string
  /** After the name: what tells two releases of the same name apart. */
  tag?: ReactNode
  /** Before the line: whether it is in the library. */
  mark?: ReactNode
  line: ReactNode
  /** What the cover offers, in its corner. */
  action?: ReactNode
  onPreload?: () => void
  onOpen?: () => void
}

/** An album or playlist in a grid, as nori's card: the cover, its name and one quiet line. */
export function CoverCard({ to, find, artwork, src, over, fallback, name, tag, mark, line, action, onPreload, onOpen }: Props) {
  const catalog = artworkUrl(artwork, 300)
  const picture = (
    <>
      <Picture
        src={src ?? catalog}
        srcSet={src ? undefined : artworkSrcSet(artwork)}
        sizes="(max-width: 767px) 50vw, 190px"
        className="absolute inset-0 h-full w-full object-cover"
        fallback={fallback}
      />
      {over}
    </>
  )
  return (
    <div className="group relative flex min-w-0 flex-col">
      <div className="relative">
        {find ? (
          <ResolvedMediaLink kind="album" {...find} className="card-cover plate">
            {picture}
            <span className="sr-only">{name}</span>
          </ResolvedMediaLink>
        ) : (
          <Link to={to!} onMouseEnter={onPreload} onClick={onOpen} aria-label={name} className="card-cover plate">
            {picture}
          </Link>
        )}
        {action}
      </div>
      <div className="pt-2 md:pb-1">
        <div className="flex items-center gap-1.5 text-sm font-medium leading-[19px] md:leading-[18px]">
          {find ? (
            <ResolvedMediaLink kind="album" {...find} className="truncate">
              {name}
            </ResolvedMediaLink>
          ) : (
            <Link to={to!} onClick={onOpen} tabIndex={-1} className="truncate">
              {name}
            </Link>
          )}
          {tag}
        </div>
        <div className="truncate text-[12.5px] leading-4 text-quiet">
          {mark}
          {line}
        </div>
      </div>
    </div>
  )
}

/** A check before the line: all of it is in the library. */
export function LibraryMark({ label }: { label: string }) {
  return (
    <span role="img" aria-label={label} title={label} className="card-mark">
      <Check />
    </span>
  )
}

/** How much of it is in the library: a ring filled that far, and the count. */
export function PartialMark({ label, present, expected }: { label: string; present: number; expected: number }) {
  return (
    <span role="img" aria-label={label} title={label} className="card-mark">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
        <circle cx="12" cy="12" r="9" opacity="0.3" />
        <circle
          cx="12"
          cy="12"
          r="9"
          pathLength={1}
          strokeDasharray={`${present / expected} 1`}
          transform="rotate(-90 12 12)"
        />
      </svg>
      {present}/{expected}
      {' · '}
    </span>
  )
}
