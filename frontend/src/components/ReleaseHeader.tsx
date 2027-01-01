import type { ReactNode } from 'react'
import { CompactDisc } from 'iconoir-react'

import { artworkSrcSet, artworkUrl, type Job } from '../api/client'
import { useCoverTint } from '../hooks/useCoverTint'
import { cx } from '../lib/cx'
import { formatPercent } from '../lib/format'
import { Sketch } from './Sketch'

type Props = {
  artwork?: string | null
  /** Pictures of people come in any shape: cut to a square rather than fitted into one. */
  crop?: boolean
  /** The glyph on the plate of one without a picture. */
  fallback?: ReactNode
  /** Left out while it is not known yet: its place is kept. */
  title?: string
  by?: ReactNode
  note?: string | null
  /** What it holds: "2019 · 8 tracks · 36:28". */
  caption?: ReactNode
  /** What is happening to it now. On a phone it stands in for the caption. */
  status?: ReactNode
  /** What else can be done with it: beside the main buttons, on a phone beside the caption. */
  tools?: ReactNode
  /** Still being read, so a missing picture may yet come. */
  pending?: boolean
  children?: ReactNode
}

/** The head of an album, a playlist, an artist, a label or a curator. */
export function ReleaseHeader({ artwork, crop, fallback, title, by, note, caption, status, tools, pending, children }: Props) {
  const template = crop ? artwork?.replace('{w}x{h}bb', '{w}x{h}cc') : artwork
  useCoverTint(artwork)
  const src = artworkUrl(template, 600)
  return (
    <header className={cx('release', !title && 'reading')} aria-busy={pending || undefined}>
      <div className={cx('plate release-cover', (src || pending) && 'sleeve')}>
        {src ? (
          <img
            key={src}
            src={src}
            srcSet={artworkSrcSet(template)}
            sizes="(max-width: 767px) 112vw, 240px"
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            decoding="async"
            fetchPriority="high"
          />
        ) : (
          !pending && (fallback ?? <CompactDisc />)
        )}
      </div>
      <div className="release-words">
        <h1>{title ?? <Line width="45%" />}</h1>
        {by && <div className="release-by">{by}</div>}
        {note && (
          <p className="release-note" title={note}>
            {note}
          </p>
        )}
      </div>
      <div className="caption release-caption">
        {status && <span className="md:hidden">{status}</span>}
        <span className={status ? 'max-md:hidden' : undefined}>{caption || (pending && <Line width="128px" />)}</span>
      </div>
      {(children || !title) && <div className="release-actions">{children ?? <span className="pill" />}</div>}
      {(tools || status) && (
        <div className="release-tools">
          {tools}
          {status && (
            <span className="caption truncate max-md:hidden">
              {status}
            </span>
          )}
        </div>
      )}
    </header>
  )
}

/** How far a download is and what it is doing, for the header's `status`. */
export function JobProgress({ job }: { job: Job }) {
  const text = `${formatPercent(job.progress)} · ${job.message || job.status}`
  return (
    <span role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress)} aria-valuetext={text}>
      {text}
    </span>
  )
}

type SketchProps = { kind: 'grid' | 'rows' | 'tracks'; count?: number }

/** The whole page while nothing of it is known yet. */
export function ReleaseSketch(props: SketchProps) {
  return (
    <>
      <ReleaseHeader pending />
      <BodySketch {...props} />
    </>
  )
}

/** What stands under the header, while it is read: a first section of cards, or an album's or a playlist's songs. */
export function BodySketch({ kind, count = 12 }: SketchProps) {
  return (
    <div className={cx('reading', kind === 'grid' && 'detail-section')}>
      {kind === 'grid' && (
        <div className="section-head">
          <div className="section-title w-full">
            <Line width="90px" />
          </div>
        </div>
      )}
      {kind === 'rows' && (
        <>
          <div className="list-bar h-[34px]" />
          <div className="list-heads" />
        </>
      )}
      {kind === 'tracks' ? (
        <div className="sketch">
          <div className="rows tracks bare">
            {Array.from({ length: Math.min(count, 24) }, (_, i) => (
              <div key={i} className="track">
                <span />
                <span className="title">
                  <Line width={`${[34, 22, 41, 28, 37][i % 5]}%`} />
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <Sketch kind={kind} count={Math.min(count, 24)} />
      )}
    </div>
  )
}

const Line = ({ width }: { width: string }) => (
  <span className="line flex-1">
    <i className="p" style={{ width }} />
  </span>
)
