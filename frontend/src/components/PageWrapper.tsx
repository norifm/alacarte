import { cx } from '../lib/cx'

type Props = {
  children: React.ReactNode
  className?: string
}

// Pages mount immediately without waiting on an exit fade.
export function PageWrapper({ children, className }: Props) {
  return <div className={cx('w-full', className)}>{children}</div>
}
