import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cx } from '../lib/cx'

type Props = {
  open: boolean
  onClose: () => void
  children?: React.ReactNode
  /** Lays the dialog out as a card: the title, the children, then the actions at the end. */
  title?: React.ReactNode
  actions?: React.ReactNode
  /** Makes the card a form. */
  onSubmit?: (e: React.FormEvent) => void
  className?: string
  label?: string
  placement?: 'top' | 'center'
}

export function Modal({ open, ...rest }: Props) {
  return open ? createPortal(<Dialog {...rest} />, document.body) : null
}

// The browser's own dialog keeps the focus inside, closes the top one alone on Escape and gives the focus
// back to what opened it.
function Dialog({ onClose, children, title, actions, onSubmit, className, label }: Omit<Props, 'open'>) {
  const ref = useRef<HTMLDialogElement>(null)
  // Read before an autoFocus in the dialog takes the focus.
  const [opener] = useState(() => document.activeElement)
  // A selection dragged out of a field ends over the scrim without closing the dialog.
  const pressedOutside = useRef(false)

  const focused = useRef<HTMLElement | null>(null)

  useLayoutEffect(() => {
    const dialog = ref.current!
    // showModal focuses the first control, so an autoFocus set before it is put back.
    const now = document.activeElement
    if (now instanceof HTMLElement && dialog.contains(now)) focused.current = now
    dialog.showModal()
    focused.current?.focus()
    return () => {
      dialog.close()
      const last = document.activeElement
      if (opener instanceof HTMLElement && (last === document.body || dialog.contains(last))) {
        opener.focus({ preventScroll: true })
      }
    }
  }, [opener])

  const body = (
    <>
      <h2 className="dialog-title">{title}</h2>
      {children}
      {actions && <div className="dialog-end">{actions}</div>}
    </>
  )

  return (
    <dialog
      ref={ref}
      aria-label={label ?? (typeof title === 'string' ? title : undefined)}
      className="dialog"
      onPointerDown={(e) => (pressedOutside.current = e.target === e.currentTarget)}
      onClick={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget && pressedOutside.current) onClose()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
        e.preventDefault()
        onClose()
      }}
      onCancel={(e) => {
        // A phone's back gesture.
        e.preventDefault()
        onClose()
      }}
    >
      <div className={cx('dialog-card', className)}>
        {title === undefined ? (
          children
        ) : onSubmit ? (
          <form onSubmit={onSubmit} className="dialog-body">{body}</form>
        ) : (
          <div className="dialog-body">{body}</div>
        )}
      </div>
    </dialog>
  )
}
