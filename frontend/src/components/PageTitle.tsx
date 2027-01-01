import { cx } from '../lib/cx'

type Props = {
  children: React.ReactNode
  /** Under the title. */
  sub?: React.ReactNode
  /** What the page offers, level with its title and ending on the page's edge. */
  aside?: React.ReactNode
  /** The page's sections, close under the title. */
  tabs?: React.ReactNode
  /** In place of the title and what is beside it, on a phone: the open find field. */
  line?: React.ReactNode
  className?: string
}

export function PageTitle({ children, sub, aside, tabs, line, className }: Props) {
  return (
    <>
      <header className={cx('page-head', tabs ? 'with-tabs' : '', className)}>
        {line}
        <h1 className={cx(line ? 'max-md:hidden' : '')}>
          {/* Literata sits low in its line: the letters stand level with what is beside them. */}
          <span className="relative bottom-[0.11em]">{children}</span>
        </h1>
        {aside && <div className={cx('head-end', line ? 'max-md:!hidden' : '')}>{aside}</div>}
        {sub && <div className="min-w-0 basis-full">{sub}</div>}
      </header>
      {tabs && <div className="page-tabs">{tabs}</div>}
    </>
  )
}
