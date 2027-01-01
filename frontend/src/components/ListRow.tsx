import { useState } from 'react'
import { Link } from 'react-router-dom'

import { artworkUrl } from '../api/client'

type Props = {
  /** The row's picture, usually a `RowArt`. */
  art: React.ReactNode
  title: React.ReactNode
  /** Whose it is. */
  by: React.ReactNode
  /** One more thing about it: its album, what it holds. */
  more?: React.ReactNode
  /** What the row offers, at its end. */
  end?: React.ReactNode
}

/** A row of a list, as nori's songs: in columns on a wide window, two lines beside the cover on a phone. */
export function ListRow({ art, title, by, more, end }: Props) {
  return (
    <div className="list-row group">
      {art}
      <div className="words">
        <div className="title">{title}</div>
        <div className="about">
          <span>{by}</span>
          {more && <span>{more}</span>}
        </div>
      </div>
      {end && <div className="end">{end}</div>}
    </div>
  )
}

/** A picture, or what stands in for it when there is none or it doesn't load. */
export function Picture({ src, fallback, ...img }: {
  src?: string | null
  fallback?: React.ReactNode
} & Pick<React.ImgHTMLAttributes<HTMLImageElement>, 'srcSet' | 'sizes' | 'className'>) {
  const [missing, setMissing] = useState<string | null>(null)
  if (!src || missing === src) return fallback
  return <img {...img} src={src} alt="" loading="lazy" decoding="async" onError={() => setMissing(src)} />
}

type RowArtProps = { artwork?: string | null; src?: string | null; to?: string | null; fallback?: React.ReactNode }

export function RowArt({ artwork, src, to, fallback }: RowArtProps) {
  const picture = <Picture src={src ?? artworkUrl(artwork, 100)} fallback={fallback} />
  return to ? (
    <Link to={to} className="row-art plate" tabIndex={-1} aria-hidden>
      {picture}
    </Link>
  ) : (
    <span className="row-art plate">{picture}</span>
  )
}
