import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpCircle, Xmark as X } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { api, type LibraryUpgrade } from '../api/client'
import { useQueue } from '../hooks/useQueue'
import { formatNames } from '../lib/format'
import { Badge } from './Badge'
import { Button } from './Button'
import { Modal } from './Modal'

const countTracks = (groups: LibraryUpgrade[]) => groups.reduce((sum, g) => sum + g.trackCount, 0)

// Tells how much of the library is lossy and lets the user pick what to
// download again in lossless. Shows nothing when there is nothing to upgrade.
export function LibraryUpgrades({ onUpgraded }: { onUpgraded: () => void }) {
  const { t } = useTranslation()
  const { jobs, loading } = useQueue()
  const [groups, setGroups] = useState<LibraryUpgrade[]>([])
  const [format, setFormat] = useState<'flac' | 'alac'>('flac')
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const upgrades = jobs.filter((j) => j.kind === 'upgrade')
  const queued = upgrades.filter((j) => j.status === 'queued' || j.status === 'running').length
  const finished = upgrades.length - queued

  const load = () =>
    api
      .libraryUpgrades()
      .then((r) => {
        setGroups(r.groups)
        setFormat(r.quality)
        return r.groups
      })
      .catch(() => null)

  useEffect(() => {
    void load()
  }, [queued, finished])

  // Upgrades that finished before the page was opened are in its list already.
  const seen = useRef<number | null>(null)
  useEffect(() => {
    if (loading) return
    if (seen.current !== null && finished > seen.current) onUpgraded()
    seen.current = finished
  }, [loading, finished, onUpgraded])

  const available = useMemo(() => groups.filter((g) => !g.queued), [groups])
  const chosen = available.filter((g) => selected.has(g.id))

  const show = () => {
    setSelected(new Set(available.map((g) => g.id)))
    setError(null)
    setOpen(true)
  }

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const submit = async () => {
    setSubmitting(true)
    setError(null)
    try {
      await api.startLibraryUpgrades(chosen.map((g) => g.id))
      setOpen(false)
      await load()
    } catch (err: any) {
      setError(err?.message || t('library.upgradeFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  if (groups.length === 0) return null

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border-hair border-[var(--hair)] bg-surface py-2 pl-4 pr-2">
        <span className="text-[15px]">{t('library.lossyTracks', { count: countTracks(groups) })}</span>
        <Button onClick={show}>
          <ArrowUpCircle /> {t('library.upgrade')}
        </Button>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        label={t('library.upgradeTitle')}
        placement="center"
        className="max-h-[calc(100dvh-4rem)] overflow-hidden flex flex-col"
      >
        <header className="shrink-0 flex items-start justify-between gap-4 p-5 border-b border-[var(--line)]">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold md:text-xl">{t('library.upgradeTitle')}</h2>
            <p className="mt-1 text-sm text-quiet">{t('library.upgradeBody', { format: formatNames([format]) })}</p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={t('selectDownloadsModal.close')}
            className="glyph quiet -mr-2 -mt-2 h-10 w-10"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <ul className="min-h-0 flex-1 overflow-auto px-2 py-2">
          {groups.map((g) => (
            <li key={g.id}>
              <label className="flex min-h-[52px] items-center gap-3 rounded-[14px] px-3 py-2 transition-colors hover:bg-[var(--hover)]">
                <input
                  type="checkbox"
                  className="disabled:cursor-not-allowed disabled:opacity-60"
                  checked={g.queued || selected.has(g.id)}
                  disabled={g.queued}
                  onChange={() => toggle(g.id)}
                  aria-label={t('selectDownloadsModal.selectAlbum', { name: g.name })}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px]">{g.name}</span>
                  <span className="block truncate text-[13px] text-quiet">
                    {g.artistName}
                    {g.kind === 'album' && ` · ${t('library.tracks', { count: g.trackCount })}`}
                  </span>
                </span>
                {g.queued && <Badge className="shrink-0">{t('library.upgradeQueued')}</Badge>}
                <Badge className="shrink-0">{formatNames(g.formats)}</Badge>
              </label>
            </li>
          ))}
        </ul>

        {error && (
          <div className="px-5 pb-2">
            <Badge variant="bad">{error}</Badge>
          </div>
        )}

        <footer className="shrink-0 p-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)]">
          <Button
            variant="ghost"
            disabled={available.length === 0}
            onClick={() => setSelected(new Set(chosen.length ? [] : available.map((g) => g.id)))}
          >
            {chosen.length ? t('selectDownloadsModal.deselectAll') : t('selectDownloadsModal.selectAll')}
          </Button>
          <Button variant="primary" onClick={submit} disabled={submitting || chosen.length === 0}>
            <ArrowUpCircle /> {t('library.upgradeStart', { count: countTracks(chosen) })}
          </Button>
        </footer>
      </Modal>
    </>
  )
}
