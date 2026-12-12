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
    <header className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <h1 className="text-[31px] leading-10 md:text-[34px] md:leading-[42px]">{children}</h1>
      {aside && <div className="flex flex-wrap items-center gap-2">{aside}</div>}
      {sub && <div className="min-w-0 basis-full">{sub}</div>}
    </header>
  )
}
