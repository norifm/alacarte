// One tooltip for the whole app, as nori's: after half a second under the pointer, or at once when the keys
// reach a control. An empty `data-hint` shows the control's accessible name; a value shows that instead.
export function startHints() {
  const hint = document.createElement('div')
  hint.className = 'control-hint'
  hint.setAttribute('aria-hidden', 'true')
  // The top layer puts it over dialogs and out of scrolling lists.
  hint.popover = 'manual'
  let anchor: HTMLElement | null = null
  let timer: number | undefined
  let keyboard = false

  const hide = () => {
    clearTimeout(timer)
    hint.remove()
    anchor = null
  }

  const show = () => {
    const label = anchor?.dataset.hint || anchor?.getAttribute('aria-label')
    // A control that shows its name needs no hint.
    if (!anchor?.isConnected || !label || anchor.innerText.trim() === label) return hide()
    hint.textContent = label
    document.body.append(hint)
    hint.showPopover?.()
    const box = anchor.getBoundingClientRect()
    const { offsetWidth: width, offsetHeight: height } = hint
    const inside = (n: number, most: number) => Math.max(8, Math.min(n, most - 8))
    const below = box.bottom + 16
    const above = box.top - height - 8
    hint.style.left = `${inside(box.left + (box.width - width) / 2, innerWidth - width)}px`
    hint.style.top = `${inside(below + height > innerHeight - 8 && above >= 8 ? above : below, innerHeight - height)}px`
  }

  const control = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>('[data-hint]') : null

  document.addEventListener('pointerover', (e) => {
    const next = control(e.target)
    if (!next || next === control(e.relatedTarget) || e.pointerType === 'touch' || e.buttons) return
    hide()
    anchor = next
    timer = window.setTimeout(show, 500)
  })
  document.addEventListener('pointerout', (e) => {
    if (anchor && control(e.target) === anchor && control(e.relatedTarget) !== anchor) hide()
  })
  document.addEventListener('focusin', (e) => {
    if (!keyboard) return
    hide()
    anchor = control(e.target)
    if (anchor) show()
  })
  document.addEventListener('focusout', (e) => {
    if (anchor && control(e.target) === anchor) hide()
  })
  window.addEventListener(
    'pointerdown',
    () => {
      keyboard = false
      hide()
    },
    true,
  )
  window.addEventListener(
    'keydown',
    (e) => {
      keyboard = true
      if (e.key !== 'Escape' || !anchor) return
      // The first Escape closes the hint alone, not the dialog under it.
      if (hint.isConnected) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      hide()
    },
    true,
  )
  window.addEventListener('blur', hide)
  window.addEventListener('resize', hide)
  window.addEventListener('scroll', (e) => anchor && e.target instanceof Node && e.target.contains(anchor) && hide(), true)
}
