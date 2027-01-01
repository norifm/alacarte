import { useEffect, useRef } from 'react'

import { cx } from '../lib/cx'
import { ChoiceRow } from './ChoiceRow'

/** A page's sections or the kinds of a result, as nori's tabs. On a phone they stay on one line that scrolls. */
export function CategoryRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <ChoiceRow
      role="group"
      aria-label={label}
      className="-mx-[var(--gutter)] flex gap-1 overflow-x-auto px-[calc(var(--gutter)-8px)] [scrollbar-width:none] md:-mx-2 md:flex-wrap md:overflow-visible md:px-0"
    >
      {children}
    </ChoiceRow>
  )
}

type Props = {
  label: string
  active: boolean
  onClick: () => void
  count?: number | null
}

/** The word and a small count. */
export function CategoryChip({ label, active, onClick, count }: Props) {
  const ref = useRef<HTMLButtonElement>(null)
  // The chosen one stays in sight, also once the counts come and make the row longer.
  useEffect(() => {
    const row = ref.current?.parentElement
    if (!active || !ref.current || !row) return
    const chip = ref.current.getBoundingClientRect()
    const { left, right } = row.getBoundingClientRect()
    row.scrollLeft += Math.max(0, chip.right + 12 - right) - Math.max(0, left + 12 - chip.left)
  }, [active, count])
  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cx('chip h-10 select-none text-[15px] font-semibold [--chip-inset:8px]', active && 'on')}
    >
      {/* One span, so the line under the chosen one runs under the number too. */}
      <span>
        {label}
        {Boolean(count) && (
          <small className={cx('ml-[5px] text-[12.5px] font-medium leading-none tabular-nums', active ? 'text-accent' : 'text-quiet')}>{count}</small>
        )}
      </span>
    </button>
  )
}
