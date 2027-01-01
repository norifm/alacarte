import { cx } from '../lib/cx'

type Props = {
  icon: React.ComponentType<{ className?: string }>
  label: string
  /** Under way: the glyph turns. */
  busy?: boolean
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'>

/** What a page or its list offers: a glyph and a quiet word beside the title or at the end of the list's bar,
    the glyph alone on a phone. */
export function PageAction({ icon: Icon, label, busy = false, className, ...rest }: Props) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-busy={busy || undefined}
      data-hint=""
      className={cx('chip list-action page-action select-none', className)}
      {...rest}
    >
      <Icon className={busy ? 'animate-spin' : undefined} />
      <span>{label}</span>
    </button>
  )
}
