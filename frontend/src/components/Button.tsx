import { cx } from '../lib/cx'

type Props = {
  variant?: 'primary' | 'accent' | 'ghost'
  active?: boolean
  className?: string
  children: React.ReactNode
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className'>

export function Button({
  variant = 'accent',
  active = false,
  className,
  children,
  ...rest
}: Props) {
  return (
    <button
      type="button"
      className={cx(
        'inline-flex min-h-11 select-none items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-[background,color] duration-150 disabled:cursor-default disabled:opacity-[0.38] [&>svg]:h-[18px] [&>svg]:w-[18px]',
        active
          ? 'border-hair border-[var(--hair)] bg-surface text-white'
          : variant === 'primary'
            ? 'bg-ink text-page hover:enabled:bg-ink/[0.88] active:enabled:bg-ink/70'
            : variant === 'ghost'
              ? 'text-white hover:enabled:bg-[var(--hover)] active:enabled:bg-[var(--press)]'
              : 'bg-[var(--veil)] text-ink hover:enabled:bg-ink/10 active:enabled:bg-ink/[0.18]',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  )
}
