type Props = {
  kind: 'grid' | 'rows'
  /** Pictures of artists. */
  round?: boolean
  count?: number
}

// Lines of their own lengths, so they read as titles.
const SHARES = [62, 46, 74, 54, 68, 40, 58, 70]
const share = (i: number, of = 1) => ({ width: `${SHARES[i % SHARES.length] * of}%` })

/** What a page still loading will show: plates where its covers or rows will stand, cut at the window's
    foot. Not drawn for the first quarter of a second, so a quick answer is simply there. */
export function Sketch({ kind, round = false, count = 24 }: Props) {
  const items = Array.from({ length: count }, (_, i) => i)
  const corners = round ? '!rounded-full' : undefined
  return (
    <div className="sketch" role="status" aria-label="Loading">
      {kind === 'grid' ? (
        <div className="card-grid">
          {items.map((i) => (
            <div key={i} className="md:pb-1">
              <i className={`p aspect-square !rounded-card ${corners ?? ''}`} />
              <span className="line mt-2 h-[19px] text-sm md:h-[18px]">
                <i className="p" style={share(i, 1.2)} />
              </span>
              <span className="line h-4 text-[12.5px]">
                <i className="p" style={share(i + 3, 0.7)} />
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="rows">
          {items.map((i) => (
            <div key={i} className="list-row">
              <i className={`p row-art ${corners ?? ''}`} />
              <div className="words">
                <span className="line title">
                  <i className="p" style={share(i)} />
                </span>
                <div className="about">
                  <span className="line">
                    <i className="p" style={share(i + 3, 0.6)} />
                  </span>
                  <span className="line max-md:!hidden">
                    <i className="p" style={share(i + 5, 0.7)} />
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
