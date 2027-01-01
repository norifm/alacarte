import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpCircle, CompactDisc, MusicNote, RefreshDouble, Search } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { api, libraryCoverUrl, type LibraryUpgrade, type UpgradeCheck } from '../api/client'
import { useEventStream } from '../hooks/useEventStream'
import { useQueue } from '../hooks/useQueue'
import { formatNames } from '../lib/format'
import { Button } from './Button'
import { RowArt } from './ListRow'
import { Messages } from './Messages'
import { Modal } from './Modal'
import { PageAction } from './PageAction'

const count = (groups: LibraryUpgrade[], key: 'upgradeable' | 'unchecked') =>
  groups.reduce((sum, g) => sum + g[key], 0)

// What the list's bar offers for lossy music that Apple Music has in lossless. New files are checked on
// their own and say nothing until there is something to upgrade. Only a library with a lot of them asks first.
export function LibraryUpgrades({ onUpgraded }: { onUpgraded: () => void }) {
  const { t } = useTranslation()
  const { jobs, loading } = useQueue()
  const [groups, setGroups] = useState<LibraryUpgrade[]>([])
  const [check, setCheck] = useState<UpgradeCheck | null>(null)
  const [format, setFormat] = useState<'flac' | 'alac'>('flac')
  const [open, setOpen] = useState(false)
  const [started, setStarted] = useState(0)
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
      })
      .catch(() => {})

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

  useEventStream(
    (type, data) => {
      if (type !== 'library.upgrades.check') return
      setCheck(data)
      if (!data.running) void load()
    },
    // The end of a check can be missed while the connection is down.
    { onStatusChange: (status) => void (status === 'open' && load()) },
  )

  const available = groups.filter((g) => g.upgradeable > 0 && !g.queued)
  const upgradeable = count(available, 'upgradeable')
  const asked = check?.running && !check.auto
  // A failed check leaves files without an answer; those are tried again on their own later.
  const many = !check?.running && !check?.failed && count(groups, 'unchecked') > 300

  const run = (action: () => Promise<UpgradeCheck>) =>
    action().then(setCheck, (err) => setError(err?.message || t('library.upgradeCheckFailed')))

  return (
    <>
      <Messages
        of={[
          started > 0 && {
            key: 'started',
            text: (
              <>
                {t('library.upgradesQueued', { count: started })} <Link to="/">{t('artist.openActivity')}</Link>
              </>
            ),
            onDismiss: () => setStarted(0),
          },
          error && { key: 'error', text: error, onDismiss: () => setError(null), bad: true },
        ]}
      />
      {asked && (
        <PageAction
          icon={RefreshDouble}
          busy
          label={t('library.upgradeChecking', { done: check.checked, total: check.total })}
          aria-label={t('library.upgradeCheckStop')}
          onClick={() => void run(api.stopUpgradeCheck)}
        />
      )}
      {many && (
        <PageAction icon={Search} label={t('library.upgradeFind')} onClick={() => void run(api.startUpgradeCheck)} />
      )}
      {upgradeable > 0 && (
        <PageAction
          icon={ArrowUpCircle}
          label={t('library.upgradeTo', { count: upgradeable })}
          onClick={() => setOpen(true)}
        />
      )}
      {open && (
        <UpgradeDialog
          groups={available}
          format={format}
          onClose={() => setOpen(false)}
          onStarted={(n) => {
            setOpen(false)
            setStarted(n)
            void load()
          }}
        />
      )}
    </>
  )
}

function UpgradeDialog({ groups, format, onClose, onStarted }: {
  groups: LibraryUpgrade[]
  format: 'flac' | 'alac'
  onClose: () => void
  onStarted: (tracks: number) => void
}) {
  const { t } = useTranslation()
  const [left, setLeft] = useState<Set<string>>(new Set())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const chosen = groups.filter((g) => !left.has(g.id))
  const tracks = count(chosen, 'upgradeable')

  const toggle = (id: string) =>
    setLeft((before) => {
      const next = new Set(before)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const submit = async () => {
    setSubmitting(true)
    setError(null)
    try {
      await api.startLibraryUpgrades(chosen.map((g) => g.id))
      onStarted(tracks)
    } catch (err: any) {
      setError(err?.message || t('library.upgradeFailed'))
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t('library.upgradeTitle')}
      className="with-list"
      actions={
        <>
          <Button onClick={onClose}>{t('library.cancel')}</Button>
          <Button onClick={submit} disabled={submitting || chosen.length === 0}>
            {t('library.upgradeStart', { count: tracks })}
          </Button>
        </>
      }
    >
      <p>{t('library.upgradeBody', { format: formatNames([format]) })}</p>
      {groups.length > 1 && (
        <div className="flex">
          <button
            type="button"
            onClick={() => setLeft(new Set(left.size ? [] : groups.map((g) => g.id)))}
            className="chip list-action -ml-2 select-none"
          >
            {left.size ? t('selectDownloadsModal.selectAll') : t('selectDownloadsModal.deselectAll')}
          </button>
        </div>
      )}
      <div className="grouped">
        {groups.map((g) => (
          <label key={g.id} className="group-row cursor-pointer hover:bg-[var(--hover)]">
            <RowArt
              src={libraryCoverUrl({ relPath: g.id })}
              fallback={g.kind === 'album' ? <CompactDisc /> : <MusicNote />}
            />
            <span className="words">
              <span className="truncate">{g.name}</span>
              <span className="sub truncate">
                {[
                  g.artistName,
                  g.kind === 'album' &&
                    (g.upgradeable === g.trackCount
                      ? t('library.tracks', { count: g.trackCount })
                      : t('library.upgradePart', { count: g.trackCount, part: g.upgradeable })),
                  formatNames(g.formats),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <input
              type="checkbox"
              checked={!left.has(g.id)}
              onChange={() => toggle(g.id)}
              aria-label={t('selectDownloadsModal.selectAlbum', { name: g.name })}
            />
          </label>
        ))}
      </div>
      {error && (
        <p role="alert" className="!text-rose-500">
          {error}
        </p>
      )}
    </Modal>
  )
}
