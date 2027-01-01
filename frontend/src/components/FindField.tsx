import { useEffect, useRef, useState } from 'react'
import { Search, Xmark } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { cx } from '../lib/cx'

type Props = {
  value: string
  onChange: (value: string) => void
  label: string
}

/** Finds in a list as it is typed: a field at the end of the title's line. On a phone it opens from a glyph
    and takes the line, so `open` tells the page to leave its title out. */
export function useFind({ value, onChange, label }: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const was = useRef(false)
  const shown = open || Boolean(value)

  useEffect(() => {
    if (open) input.current?.focus()
    else if (was.current) trigger.current?.focus()
    was.current = open
  }, [open])

  const close = () => {
    setOpen(false)
    onChange('')
  }

  const field = (ref?: React.Ref<HTMLInputElement>) => (
    <label className={cx('field find-field', ref ? 'min-w-0 flex-1 md:hidden' : 'max-md:hidden')}>
      <Search />
      <input
        ref={ref}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && close()}
        placeholder={label}
        aria-label={label}
      />
    </label>
  )

  return {
    field: field(),
    glyph: (
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label}
        data-hint=""
        className="glyph quiet md:hidden"
      >
        <Search className="h-6 w-6" />
      </button>
    ),
    /** The phone's open field, in place of the title; null while it is closed. */
    line: shown ? (
      <div className="flex min-h-12 w-full items-center gap-1.5 md:hidden">
        {field(input)}
        <button type="button" onClick={close} aria-label={t('library.closeFind')} data-hint="" className="glyph quiet">
          <Xmark className="h-6 w-6" />
        </button>
      </div>
    ) : null,
  }
}
