import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Check } from 'iconoir-react'

import { pickSort, type SortOption, type SortValue } from '../lib/sort'

const EDGE = 8

type Props = {
  value: SortValue
  options: SortOption[]
  onChange: (next: SortValue) => void
}

/** A list's order and which way it runs. Opens the others; picking the one in use turns it around. */
export function SortButton({ value, options, onChange }: Props) {
  const { t } = useTranslation()
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null)
  const location = useLocation()

  const { label, kind = 'text' } = options.find((o) => o.key === value.key) ?? options[0]
  const way = value.dir ? t(`sort.ways.${kind}.${value.dir}`) : undefined
  const Arrow = value.dir === 'up' ? ArrowUp : ArrowDown

  const close = () => {
    setOpen(false)
    button.current?.focus({ preventScroll: true })
  }

  useEffect(() => setOpen(false), [location])

  // Placed once drawn: under the button and level with its left edge, moved or turned up to stay in the window.
  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) return setPlace(null)
    const at = button.current.getBoundingClientRect()
    const { width, height } = menu.current.getBoundingClientRect()
    const below = at.bottom + 4
    const top = below + height > innerHeight - EDGE ? at.top - height - 4 : below
    setPlace({
      left: Math.max(EDGE, Math.min(at.left, innerWidth - width - EDGE)),
      top: Math.max(EDGE, Math.min(top, innerHeight - height - EDGE)),
    })
  }, [open])

  useEffect(() => {
    if (place) menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true })
  }, [place])

  useEffect(() => {
    if (!open) return
    const away = () => setOpen(false)
    const pressed = (e: Event) => {
      const at = e.target as Node
      if (!menu.current?.contains(at) && !button.current?.contains(at)) away()
    }
    // The page scrolls in a pane of its own, out from under the menu.
    const scrolled = (e: Event) => {
      if ((e.target as Node).contains(button.current)) away()
    }
    document.addEventListener('pointerdown', pressed, true)
    document.addEventListener('scroll', scrolled, true)
    window.addEventListener('resize', away)
    return () => {
      document.removeEventListener('pointerdown', pressed, true)
      document.removeEventListener('scroll', scrolled, true)
      window.removeEventListener('resize', away)
    }
  }, [open])

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Tab moves on from the button, as if the menu had never been there.
    if (e.key === 'Tab') return close()
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])]
    const at = items.indexOf(document.activeElement as HTMLElement)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key]
    if (e.key !== 'Escape' && to === undefined) return
    e.preventDefault()
    // A dialog under the menu stays open.
    e.stopPropagation()
    if (to === undefined) close()
    else items.at(to % items.length)?.focus()
  }

  return (
    <>
      <button
        ref={button}
        id={id}
        type="button"
        className="chip on list-action sort-chip select-none"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={way ? t('sort.sortByWay', { label, way }) : t('sort.sortBy', { label })}
        data-hint={way}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
          e.preventDefault()
          setOpen(true)
        }}
      >
        <span>{label}</span>
        {value.dir && <Arrow aria-hidden />}
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            aria-labelledby={id}
            className="popover fixed z-[70] max-h-[calc(100dvh-16px)] w-max min-w-[160px] max-w-[280px] overflow-y-auto"
            style={place ?? { left: 0, top: 0, visibility: 'hidden' }}
            onKeyDown={onKeyDown}
          >
            {options.map((option) => {
              const chosen = option.key === value.key
              return (
                <button
                  key={option.key}
                  type="button"
                  role="menuitemradio"
                  aria-checked={chosen}
                  tabIndex={-1}
                  className="popover-item min-h-10 [@media(pointer:coarse)]:min-h-12"
                  onClick={() => {
                    onChange(pickSort(value, option))
                    close()
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  {chosen && <Check aria-hidden />}
                </button>
              )
            })}
          </div>,
          document.body,
        )}
    </>
  )
}
