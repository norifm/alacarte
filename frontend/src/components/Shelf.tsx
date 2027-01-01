import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { NavArrowLeft, NavArrowRight } from 'iconoir-react'

import { cx } from '../lib/cx'

/** The least a card is wide on a wide window. */
const LEAST = 150

/** A heading and a row of cards under it that scrolls sideways, as nori's: whole cards between the gutters on
    a wide window, paged by arrows over its ends, and on a phone running out to the window's edges. */
export function Shelf({ title, to, tools, children }: {
  title: string
  /** Where all of it is. The heading goes there. */
  to?: string
  /** What the shelf offers, in place of the heading's arrow. */
  tools?: React.ReactNode
  children: React.ReactNode
}) {
  const row = useRef<HTMLDivElement>(null)
  const [side, setSide] = useState(0)
  const [ends, setEnds] = useState({ start: true, end: true })

  const look = () => {
    const el = row.current
    if (!el) return
    const next = { start: el.scrollLeft <= 1, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 }
    setEnds((now) => (now.start === next.start && now.end === next.end ? now : next))
  }

  useLayoutEffect(() => {
    const el = row.current
    if (!el) return
    const fit = () => {
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0
      const room = el.clientWidth - 2 * gap
      const columns = Math.max(2, Math.floor((room + gap) / (LEAST + gap)))
      setSide((room - (columns - 1) * gap) / columns)
    }
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  useEffect(look, [side, children])

  const page = (by: number) => {
    const el = row.current
    if (!el) return
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollBy({ left: by * (el.clientWidth - gap), behavior: still ? 'instant' : 'smooth' })
  }

  const heading = <span className="truncate">{title}</span>
  return (
    <section>
      <div className="section-head">
        <h2 className="section-title min-w-0 flex-1">
          {to ? (
            <Link to={to} className="flex min-w-0 flex-1 items-center gap-2">
              {heading}
              <NavArrowRight className={cx('h-5 w-5 shrink-0 text-quiet', !tools && 'ml-auto')} aria-hidden />
            </Link>
          ) : (
            heading
          )}
        </h2>
        {tools && <div className="list-tools">{tools}</div>}
      </div>
      <div className="shelf" style={{ '--side': `${side}px` } as React.CSSProperties}>
        <div ref={row} className="shelf-row" onScroll={look}>
          {children}
        </div>
        {/* The keys reach every card already. */}
        <button type="button" tabIndex={-1} aria-hidden className={cx('shelf-arrow back', !ends.start && 'shown')} onClick={() => page(-1)}>
          <NavArrowLeft />
        </button>
        <button type="button" tabIndex={-1} aria-hidden className={cx('shelf-arrow on', !ends.end && 'shown')} onClick={() => page(1)}>
          <NavArrowRight />
        </button>
      </div>
    </section>
  )
}
