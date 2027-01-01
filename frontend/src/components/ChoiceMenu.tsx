import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check } from 'iconoir-react'

const EDGE = 8

type Props<T extends string> = {
  /** What opened it: the menu hangs under its end and gives the focus back to it. */
  anchor: HTMLElement
  label: string
  value: T
  options: Array<{ value: T; label: string }>
  onPick: (value: T) => void
  onClose: () => void
}

// The answers to a long choice, as nori's: a plate beside what opened it, the one chosen ticked.
export function ChoiceMenu<T extends string>({ anchor, label, value, options, onPick, onClose }: Props<T>) {
  const menu = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null)
  const typed = useRef({ word: '', at: 0 })

  const close = () => {
    onClose()
    anchor.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    const at = anchor.getBoundingClientRect()
    const { width, height } = menu.current!.getBoundingClientRect()
    const below = at.bottom + 4
    const top = below + height > innerHeight - EDGE ? at.top - height - 4 : below
    setPlace({
      left: Math.max(EDGE, Math.min(at.right - width, innerWidth - width - EDGE)),
      top: Math.max(EDGE, Math.min(top, innerHeight - height - EDGE)),
    })
  }, [anchor])

  useEffect(() => {
    if (!place) return
    const chosen = menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')
    chosen?.scrollIntoView({ block: 'nearest' })
    ;(chosen ?? menu.current?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true })
  }, [place])

  useEffect(() => {
    const pressed = (e: Event) => {
      const at = e.target as Node
      if (!menu.current?.contains(at) && !anchor.contains(at)) onClose()
    }
    const scrolled = (e: Event) => {
      if ((e.target as Node).contains(anchor)) onClose()
    }
    document.addEventListener('pointerdown', pressed, true)
    document.addEventListener('scroll', scrolled, true)
    window.addEventListener('resize', onClose)
    return () => {
      document.removeEventListener('pointerdown', pressed, true)
      document.removeEventListener('scroll', scrolled, true)
      window.removeEventListener('resize', onClose)
    }
  }, [anchor, onClose])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') return close()
    const items = [...menu.current!.querySelectorAll<HTMLElement>('button')]
    const at = items.indexOf(document.activeElement as HTMLElement)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key]
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      return close()
    }
    if (to !== undefined) {
      e.preventDefault()
      return items.at(to % items.length)?.focus()
    }
    // Letters go to the answer that starts with them, as in the browser's own list.
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return
    const now = Date.now()
    const before = now - typed.current.at < 800 ? typed.current.word : ''
    if (e.key === ' ' && !before) return
    e.preventDefault()
    const word = before + e.key.toLowerCase()
    typed.current = { word, at: now }
    const from = word.length === 1 ? at + 1 : at
    const found = options.findIndex((_, i) => options[(from + i) % options.length].label.toLowerCase().startsWith(word))
    if (found >= 0) items[(from + found) % options.length].focus()
  }

  return createPortal(
    <div
      ref={menu}
      role="menu"
      aria-label={label}
      className="popover fixed z-[70] max-h-[calc(100dvh-16px)] w-max min-w-[160px] max-w-[280px] overflow-y-auto"
      style={place ?? { left: 0, top: 0, visibility: 'hidden' }}
      onKeyDown={onKeyDown}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="menuitemradio"
          aria-checked={option.value === value}
          tabIndex={-1}
          className="popover-item min-h-10 [@media(pointer:coarse)]:min-h-12"
          onClick={() => {
            close()
            if (option.value !== value) onPick(option.value)
          }}
        >
          <span className="min-w-0 flex-1 truncate">{option.label}</span>
          {option.value === value && <Check aria-hidden />}
        </button>
      ))}
    </div>,
    document.body,
  )
}
