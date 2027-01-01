import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, type LibraryUpgrade, type UpgradeCheck } from '../api/client'
import { useEventStream } from '../hooks/useEventStream'
import { useQueue } from '../hooks/useQueue'
import { useWaitLabel } from '../hooks/useWaitLabel'
import { formatNames } from '../lib/format'
import { Button } from './Button'
import { Modal } from './Modal'
import { ProgressBar } from './ProgressBar'

const count = (groups: LibraryUpgrade[], key: 'trackCount' | 'upgradeable' | 'unchecked') =>
  groups.reduce((sum, g) => sum + g[key], 0)

// Tells how much of the library is lossy, checks which of it Apple Music has in
// lossless, and lets the user pick what to download again from that. Shows
// nothing when nothing is lossy.
export function LibraryUpgrades({ onUpgraded }: { onUpgraded: () => void }) {
  const { t } = useTranslation()
  const { jobs, loading } = useQueue()
  const [groups, setGroups] = useState<LibraryUpgrade[]>([])
  const [check, setCheck] = useState<UpgradeCheck | null>(null)
  const [format, setFormat] = useState<'flac' | 'alac'>('flac')
  const [open, setOpen] = useState(false)
  const [deselected, setDeselected] = useState<Set<string>>(new Set())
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
        setCheck(r.check)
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

  const checking = Boolean(check?.running)
  const waitLabel = useWaitLabel(checking ? check?.waitingUntil : null)
  useEventStream(
    (type, data) => {
      if (type !== 'library.upgrades.check') return
      setCheck(data)
      if (!data.running) void load()
    },
    // The end of a check can be missed while the connection is down.
    { onStatusChange: (status) => void (status === 'open' && load()) },
  )

  const lossy = count(groups, 'trackCount')
  const unchecked = count(groups, 'unchecked')
  const answered = lossy - unchecked
  const offered = useMemo(() => groups.filter((g) => g.upgradeable > 0 || g.queued), [groups])
  const upgradeable = count(groups, 'upgradeable')
  const available = offered.filter((g) => !g.queued)
  const chosen = available.filter((g) => !deselected.has(g.id))

  const show = () => {
    setDeselected(new Set())
    setError(null)
    setOpen(true)
  }

  const toggle = (id: string) =>
    setDeselected((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const startCheck = async (again: boolean) => {
    setError(null)
    setDeselected(new Set())
    try {
      setCheck(await api.startUpgradeCheck(again))
    } catch (err: any) {
      setError(err?.message || t('library.upgradeCheckFailed'))
    }
  }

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
      <div className="grouped">
        <div className="group-row">
          <span className="words">
            <span>{t('library.lossyTracks', { count: lossy })}</span>
            {!checking && unchecked === 0 && (
              <span className="sub">{t('library.upgradeable', { count: upgradeable })}</span>
            )}
          </span>
          <button type="button" onClick={show} className="pill small quiet">
            {t('library.upgrade')}
          </button>
        </div>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        label={t('library.upgradeTitle')}
        className="!max-w-[36rem] overflow-hidden flex flex-col"
      >
        <h2 className="dialog-title shrink-0 px-[var(--pad-dialog)] pt-[var(--pad-dialog)]">{t('library.upgradeTitle')}</h2>

        {checking ? (
          <div className="flex flex-col gap-2 px-[var(--pad-dialog)] pt-3">
            <ProgressBar
              value={check!.total ? (check!.checked / check!.total) * 100 : 0}
              label={t('library.upgradeChecking', { done: check!.checked, total: check!.total })}
            />
            {check!.waitingUntil && (
              <p className="text-xs text-amber-500">{t('settings.backfillWaitingApple', { time: waitLabel })}</p>
            )}
          </div>
        ) : (
          <div className="shrink-0 px-[var(--pad-dialog)] pt-2.5 text-quiet">
            <p>
              {t('library.lossyTracks', { count: lossy })}{' '}
              {answered > 0 && t('library.upgradeable', { count: upgradeable })}
            </p>
            {available.length > 0 && (
              <p className="mt-1">{t('library.upgradeBody', { format: formatNames([format]) })}</p>
            )}
            {answered > 0 && unchecked > 0 && (
              <p className="mt-1">{t('library.upgradeUnchecked', { count: unchecked })}</p>
            )}
          </div>
        )}

        {!checking && offered.length > 0 && (
          <ul className="min-h-0 flex-1 overflow-auto p-2">
            {offered.map((g) => (
              <li key={g.id}>
                <label className="flex min-h-[52px] items-center gap-3 rounded-[10px] px-2 py-2 transition-colors hover:bg-[var(--hover)] active:bg-[var(--press)]">
                  <input
                    type="checkbox"
                    className="disabled:cursor-not-allowed disabled:opacity-60"
                    checked={g.queued || !deselected.has(g.id)}
                    disabled={g.queued}
                    onChange={() => toggle(g.id)}
                    aria-label={t('selectDownloadsModal.selectAlbum', { name: g.name })}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px]">{g.name}</span>
                    <span className="block truncate text-[13px] text-quiet">
                      {g.artistName}
                      {g.kind === 'album' &&
                        ` · ${
                          g.queued || g.upgradeable === g.trackCount
                            ? t('library.tracks', { count: g.trackCount })
                            : t('library.upgradePart', { count: g.trackCount, part: g.upgradeable })
                        }`}
                    </span>
                  </span>
                  <span className="shrink-0 text-[13px] text-quiet">
                    {g.queued ? t('library.upgradeQueued') : formatNames(g.formats)}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}

        {error && <p className="px-[var(--pad-dialog)] pt-2 text-[13px] text-rose-500">{error}</p>}

        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-1 py-1.5 pl-[var(--pad-dialog)] pr-1 md:gap-2 md:p-[var(--pad-dialog)]">
          {checking ? (
            <>
              <Button onClick={() => setOpen(false)}>{t('selectDownloadsModal.close')}</Button>
              <Button onClick={() => void api.stopUpgradeCheck().catch(() => {})}>{t('library.upgradeCheckStop')}</Button>
            </>
          ) : (
            <>
              {available.length > 1 && (
                <Button
                  className="-ml-3 mr-auto"
                  onClick={() => setDeselected(new Set(chosen.length ? available.map((g) => g.id) : []))}
                >
                  {chosen.length ? t('selectDownloadsModal.deselectAll') : t('selectDownloadsModal.selectAll')}
                </Button>
              )}
              <Button onClick={() => setOpen(false)}>{t('library.cancel')}</Button>
              <Button onClick={() => void startCheck(unchecked === 0)}>
                {unchecked > 0 ? t('library.upgradeCheck', { count: unchecked }) : t('library.upgradeCheckAgain')}
              </Button>
              {available.length > 0 && (
                <Button onClick={submit} disabled={submitting || chosen.length === 0}>
                  {t('library.upgradeStart', { count: count(chosen, 'upgradeable') })}
                </Button>
              )}
            </>
          )}
        </footer>
      </Modal>
    </>
  )
}
