import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { NavArrowRight as ChevronRight } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import type { PublicSettings } from '../../api/client'
import { ChoiceMenu } from '../../components/ChoiceMenu'
import { ChoiceRow } from '../../components/ChoiceRow'
import { cx } from '../../lib/cx'

export type Flash = (message: string) => void

type Option<T extends string> = {
  value: T
  label: string
  /** In the row, where the whole label would be too long. */
  short?: string
}

/** Rows on one plate under their small capitals. */
export function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="group-label">{title}</h2>
      <div className="grouped">{children}</div>
    </section>
  )
}

/** A block of a group that is more than one line. */
export function BlockRow({ under, className, children }: { under?: boolean; className?: string; children: React.ReactNode }) {
  return <div className={cx('group-row block-row', under && 'under', className)}>{children}</div>
}

/** What a form does, at the end of its rows. */
export function ActionsRow({ children }: { children: React.ReactNode }) {
  return <div className="group-row actions-row">{children}</div>
}

export function Words({ label, sub }: { label: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <span className="words">
      <span>{label}</span>
      {sub && <span className="sub">{sub}</span>}
    </span>
  )
}

/** A row that opens something: a dialog, or a page of its own. */
export function OpenRow({ label, sub, value, onClick }: {
  label: string
  sub?: React.ReactNode
  value?: string
  onClick: () => void
}) {
  return (
    <button type="button" className="group-row" aria-haspopup="dialog" onClick={onClick}>
      <Words label={label} sub={sub} />
      {value && <span className="value">{value}</span>}
      <ChevronRight className="chevron" aria-hidden />
    </button>
  )
}

export function SwitchRow({ label, sub, checked, disabled, under, onChange }: {
  label: string
  sub?: React.ReactNode
  checked: boolean
  disabled?: boolean
  /** It belongs to the row above it. */
  under?: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <label className={cx('group-row', under && 'under', disabled ? 'off' : 'cursor-pointer')}>
      <Words label={label} sub={sub} />
      <input
        type="checkbox"
        className="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  )
}

/** A field typed in its row: its name, then what it holds. */
export function FieldRow({ label, children, ...input }: {
  label: string
  /** At the end of the row. */
  children?: React.ReactNode
} & React.InputHTMLAttributes<HTMLInputElement>) {
  const { t } = useTranslation()
  return (
    <div className="group-row field-row">
      <label>
        <span className="name">{label}</span>
        <input spellCheck={false} {...input} placeholder={input.placeholder ?? t('settings.notSet')} className="plain" />
      </label>
      {children}
    </div>
  )
}

/** A number in its row, where a value stands. */
export function NumberRow({ label, ...input }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="group-row number-row under">
      <span className="words">{label}</span>
      <input type="number" inputMode="decimal" {...input} className="plain" />
    </label>
  )
}

// Lays a row's choices out as nori's: on one line sharing its width, or when their words don't fit, in
// equal columns, as few rows as fit (two of two, not three and one), else one to a line.
function useChoices(words: string) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = ref.current?.querySelector<HTMLElement>('.choices')
    if (!row) return
    const fit = () => {
      if (!row.clientWidth) return
      const chips = [...row.querySelectorAll<HTMLElement>(':scope > .chip')]
      row.style.gridTemplateColumns = `repeat(${chips.length}, max-content)`
      const widths = chips.map((chip) => chip.offsetWidth)
      const gap = parseFloat(getComputedStyle(row).columnGap)
      const room = (columns: number) => row.clientWidth - gap * (columns - 1)
      if (widths.reduce((a, b) => a + b, 0) <= room(chips.length)) {
        row.style.gridTemplateColumns = `repeat(${chips.length}, minmax(max-content, 1fr))`
        return
      }
      let columns = chips.length - 1
      while (columns > 1 && (chips.length % columns === 1 || Math.max(...widths) > room(columns) / columns)) columns--
      row.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`
    }
    const sizes = new ResizeObserver(fit)
    sizes.observe(row)
    fit()
    void document.fonts.ready.then(fit)
    return () => sizes.disconnect()
  }, [words])
  return ref
}

/** A short choice: every option in sight, the one picked underlined. */
export function ChoicesRow<T extends string>({ label, value, options, onChange }: {
  label: string
  value: T
  options: Array<Option<T>>
  onChange: (value: T) => void
}) {
  const row = useChoices(options.map((o) => o.label).join())
  return (
    <div ref={row} className="group-row chips-row">
      <span>{label}</span>
      <ChoiceRow className="choices" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            className={cx('chip', o.value === value && 'on')}
            onClick={() => o.value !== value && onChange(o.value)}
          >
            <span>{o.label}</span>
          </button>
        ))}
      </ChoiceRow>
    </div>
  )
}

/** The versions offered, any number of them, each with its own underline. */
export function VersionsRow({ value, onChange }: {
  value: PublicSettings['versionOptions']
  onChange: (value: PublicSettings['versionOptions']) => void
}) {
  const { t } = useTranslation()
  const versions = [
    { group: 'lossless', label: t('settings.versionLossless') },
    { group: 'atmos', label: t('settings.versionAtmos') },
    { group: 'aac', label: t('settings.versionAac') },
  ] as const
  const row = useChoices(versions.map((v) => v.label).join())
  return (
    <div ref={row} className="group-row chips-row under">
      <span>{t('settings.versionsToOffer')}</span>
      <ChoiceRow className="choices" role="group" aria-label={t('settings.versionsToOffer')}>
        {versions.map(({ group, label }) => {
          const on = value.includes(group)
          return (
            <button
              key={group}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? value.filter((g) => g !== group) : [...value, group])}
              className={cx('chip', on && 'on')}
            >
              <span>{label}</span>
            </button>
          )
        })}
      </ChoiceRow>
    </div>
  )
}

/** A long choice: its value at the row's end, its answers in a menu. */
export function SelectRow<T extends string>({ label, sub, value, options, disabled, under, onChange }: {
  label: string
  sub?: string
  value: T
  options: Array<Option<T>>
  disabled?: boolean
  under?: boolean
  onChange: (value: T) => void
}) {
  const row = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const chosen = options.find((o) => o.value === value)
  const shown = chosen?.short ?? chosen?.label ?? value
  return (
    <>
      <button
        ref={row}
        type="button"
        className={cx('group-row', under && 'under', disabled && 'off')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label}, ${shown}`}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <Words label={label} sub={sub} />
        <span className="value">{shown}</span>
        <ChevronRight className="chevron" aria-hidden />
      </button>
      {open && (
        <ChoiceMenu anchor={row.current!} label={label} value={value} options={options} onPick={onChange} onClose={close} />
      )}
    </>
  )
}

type HintTone = 'dim' | 'warn' | 'error'

const HINT_TONE: Record<HintTone, string> = {
  dim: 'text-quiet',
  warn: 'text-amber-500',
  error: 'text-rose-500',
}

/** What is wrong with a field, under it. */
export function HintSlot({ hint }: { hint: { tone: HintTone; text: string } | null }) {
  return (
    <AnimatePresence initial={false}>
      {hint && (
        <motion.div
          key="hint-slot"
          role="status"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          style={{ overflow: 'hidden' }}
        >
          <div className={cx('text-[13px] leading-[17px]', HINT_TONE[hint.tone])}>{hint.text}</div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
