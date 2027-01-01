type Props = {
  icon: React.ComponentType
  title: string
  body?: React.ReactNode
  /** The way on. */
  children?: React.ReactNode
}

/** A page with nothing to list, as nori's: its glyph in a disc, what it says and a line under, in the middle
    of the room the page leaves. */
export function Empty({ icon: Icon, title, body, children }: Props) {
  return (
    <div className="empty-note" role="status">
      <span className="mb-[25px] grid h-[72px] w-[72px] place-items-center rounded-full bg-[color-mix(in_srgb,var(--ink)_8%,var(--page))] text-quiet [&>svg]:h-8 [&>svg]:w-8">
        <Icon />
      </span>
      <h2 className="font-display text-[22px] font-bold leading-[30px] [overflow-wrap:anywhere]">{title}</h2>
      {body && <p className="mt-1.5 max-w-[60ch] text-sm text-quiet [overflow-wrap:anywhere]">{body}</p>}
      {children && <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  )
}
