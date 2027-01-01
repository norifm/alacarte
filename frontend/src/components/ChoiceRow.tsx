import { useLayoutEffect, useRef } from 'react'

const ON = '.chip.on:not(.list-action), .choice.on'

// An element's place inside its row. Read from the layout, not the screen, so a dialog still growing open
// doesn't shrink it.
function placeIn(row: HTMLElement, el: HTMLElement): { x: number; y: number } {
  const parent = el.offsetParent as HTMLElement | null
  if (!parent || parent === row) return { x: el.offsetLeft, y: el.offsetTop }
  const at = placeIn(row, parent)
  return { x: at.x + parent.clientLeft + el.offsetLeft, y: at.y + parent.clientTop + el.offsetTop }
}

// The underline of a chosen one: as wide as its label, 10 px below the label's middle.
function underline(row: HTMLElement, chip: HTMLElement) {
  const label = chip.querySelector<HTMLElement>(':scope > span') ?? chip
  const { x, y } = placeIn(row, label)
  return { x, y: y + label.offsetHeight / 2 + 10, w: label.offsetWidth }
}

// A row of `.chip` choices, or a list of `.choice` ones, as nori's: one accent underline glides from the old choice to the new one. With
// several chosen each chip has its own (`.chip.on` in global.css).
export function ChoiceRow({ children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  const rowRef = useRef<HTMLDivElement>(null)
  const lineRef = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const row = rowRef.current!
    const line = lineRef.current!
    let chosen: HTMLElement | null = null
    let drawn = ''

    const sync = () => {
      const on = row.querySelectorAll<HTMLElement>(ON)
      row.toggleAttribute('data-sliding-underline', on.length < 2)
      const chip = on.length === 1 && on[0].offsetWidth > 0 ? on[0] : null
      const place = chip && underline(row, chip)
      const next = place ? `${place.x} ${place.y} ${place.w}` : ''
      if (next === drawn) return
      // Only a new choice glides; after a resize or a longer label the line is simply there.
      if (!chosen || !chip) line.classList.remove('animate')
      else if (chip !== chosen) line.classList.add('animate')
      chosen = chip
      drawn = next
      line.style.opacity = place ? '1' : '0'
      if (!place) return
      line.style.setProperty('--line-x', `${place.x}px`)
      line.style.setProperty('--line-y', `${place.y}px`)
      line.style.setProperty('--line-w', `${place.w}px`)
    }

    const sizes = new ResizeObserver(sync)
    const watch = () => {
      sizes.disconnect()
      sizes.observe(row)
      // The chips and their words too: a font, a language or a count changes them without the row.
      row.querySelectorAll('.chip, .choice, .chip > *, .choice > *').forEach((el) => sizes.observe(el))
    }
    const choices = new MutationObserver((changes) => {
      if (changes.some((c) => c.type === 'childList')) watch()
      sync()
    })
    const settled = () => {
      if (line.getAnimations().length === 0) line.classList.remove('animate')
    }
    sync()
    watch()
    choices.observe(row, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
    line.addEventListener('transitionend', settled)
    line.addEventListener('transitioncancel', settled)
    return () => {
      sizes.disconnect()
      choices.disconnect()
      line.removeEventListener('transitionend', settled)
      line.removeEventListener('transitioncancel', settled)
    }
  }, [])

  return (
    <div ref={rowRef} {...rest}>
      {children}
      <span ref={lineRef} className="selection-line" aria-hidden />
    </div>
  )
}
