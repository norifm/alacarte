export function PageTitle({
  children,
  sub,
  aside,
}: {
  children: React.ReactNode
  sub?: React.ReactNode
  aside?: React.ReactNode
}) {
  return (
    <header className="mt-1.5 md:-mb-[7px] md:mt-[3px] flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <h1 className="text-[31px] leading-10 md:text-[34px] md:leading-[52px] md:tracking-[-0.5px]">
        {/* Literata sits low in its line: the letters stand level with what is beside them. */}
        <span className="relative bottom-[0.11em]">{children}</span>
      </h1>
      {aside && <div className="flex flex-wrap items-center gap-2">{aside}</div>}
      {sub && <div className="min-w-0 basis-full">{sub}</div>}
    </header>
  )
}
