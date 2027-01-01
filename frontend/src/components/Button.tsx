import { cx } from '../lib/cx'

type Props = {
  variant?: 'primary' | 'accent' | 'ghost'
  className?: string
  children: React.ReactNode
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className'>

const LOOKS = { primary: 'pill', accent: 'pill quiet', ghost: 'text-action' }

// The page's own button in ink, a quiet one on a veil of it, or a word alone. In a dialog all are words.
export function Button({ variant = 'accent', className, children, ...rest }: Props) {
  return (
    <button type="button" className={cx('button select-none', LOOKS[variant], className)} {...rest}>
      {children}
    </button>
  )
}
