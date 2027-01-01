import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Calendar, CheckCircle, Download, Playlist as ListMusic, WarningTriangle } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import {
  api,
  artworkUrl,
  type BackfillPreview,
  type FollowedPlaylist,
  type QualityPreference,
} from '../api/client'
import { useAppSettings } from '../hooks/useAppSettings'
import { formatRelativeTime } from '../lib/format'
import { Button } from './Button'
import { Modal } from './Modal'
import { QualityPicker } from './QualityPicker'

// Both actions fit beside each other on a phone.
const compact = 'max-md:!px-3 max-md:!text-[13px] max-md:[&>svg]:hidden'

type Props = {
  playlists: FollowedPlaylist[]
  // Tracks per playlist that are queued, downloading or waiting for the queue.
  inQueue: Record<string, number>
  onQueued: (tracks: number) => void
  onFutureOnly: (playlists: number) => void
}

// One line per followed playlist, for acting on many of them at once.
export function FollowedPlaylistTable({ playlists, inQueue, onQueued, onFutureOnly }: Props) {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [dialog, setDialog] = useState<'download' | 'futureOnly' | null>(null)

  // Only what is listed counts, so an action never reaches a filtered out row.
  const selected = playlists.filter((p) => picked.has(p.id)).map((p) => p.id)
  const allSelected = playlists.length > 0 && selected.length === playlists.length

  const toggle = (id: string) => {
    const next = new Set(selected)
    if (!next.delete(id)) next.add(id)
    setPicked(next)
  }

  const finish = (report: () => void) => {
    setDialog(null)
    setPicked(new Set())
    report()
  }

  return (
    <div className="flex flex-col gap-[var(--gap-row)]">
      <div className="grouped sticky top-[var(--top-h)] z-10 flex min-h-[60px] flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2">
        <label className="flex min-h-11 flex-1 cursor-pointer items-center gap-3 whitespace-nowrap text-[15px]">
          <input
            type="checkbox"
            checked={allSelected}
            ref={(el) => {
              if (el) el.indeterminate = selected.length > 0 && !allSelected
            }}
            onChange={() => setPicked(new Set(allSelected ? [] : playlists.map((p) => p.id)))}
          />
          {selected.length > 0
            ? t('following.selectedCount', { count: selected.length })
            : t('following.selectAll', { count: playlists.length })}
        </label>
        {selected.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" className={compact} onClick={() => setDialog('futureOnly')}>
              <Calendar />
              {t('following.futureOnly')}
            </Button>
            <Button variant="primary" className={compact} onClick={() => setDialog('download')}>
              <Download />
              {t('following.downloadMissing')}
            </Button>
          </div>
        )}
      </div>

      <div className="grouped">
        {playlists.map((playlist) => (
          <PlaylistRow
            key={playlist.id}
            playlist={playlist}
            inQueue={inQueue[playlist.id] || 0}
            checked={picked.has(playlist.id)}
            onToggle={() => toggle(playlist.id)}
          />
        ))}
      </div>

      <Modal
        open={dialog !== null}
        onClose={() => setDialog(null)}
        placement="center"
        className="!max-w-[30rem]"
        label={dialog === 'futureOnly' ? t('following.futureOnly') : t('following.downloadMissing')}
      >
        {dialog === 'download' ? (
          <DownloadDialog
            ids={selected}
            onClose={() => setDialog(null)}
            onDone={(tracks) => finish(() => onQueued(tracks))}
          />
        ) : (
          <FutureOnlyDialog
            ids={selected}
            onClose={() => setDialog(null)}
            onDone={(count) => finish(() => onFutureOnly(count))}
          />
        )}
      </Modal>
    </div>
  )
}

function PlaylistRow({ playlist, inQueue, checked, onToggle }: {
  playlist: FollowedPlaylist
  inQueue: number
  checked: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation()
  const art = artworkUrl(playlist.artworkTemplate, 100)
  const missing = playlist.missingTrackCount
  return (
    <div className="group-row transition-colors hover:bg-[var(--hover)]">
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        aria-label={t('following.selectPlaylist', { name: playlist.name })}
      />
      <div className="plate grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-cover">
        {art ? (
          <img src={art} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <ListMusic className="h-5 w-5" />
        )}
      </div>
      <div className="grid min-w-0 flex-1 gap-x-4 md:grid-cols-[minmax(0,1fr)_110px_170px_120px] md:items-center">
        <div className="min-w-0">
          <Link
            to={playlist.libraryId ? `/playlist/library/${playlist.libraryId}` : `/playlist/${playlist.catalogId}`}
            className="block truncate"
          >
            {playlist.name}
          </Link>
          <div className="sub truncate">
            {t('following.trackCount', { count: playlist.totalTrackCount })}
          </div>
        </div>
        {/* Columns on a wide window, one line of words on a phone. */}
        <div className="flex min-w-0 flex-wrap gap-x-3 text-[13px] tabular-nums text-quiet md:contents">
          <span className={missing > 0 ? 'text-amber-500' : 'flex items-center gap-1.5'}>
            {missing > 0 ? (
              t('following.missingCount', { count: missing })
            ) : playlist.fullyDownloaded ? (
              <>
                <CheckCircle className="h-3.5 w-3.5 shrink-0 text-on" />
                {t('following.complete')}
              </>
            ) : null}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 max-md:empty:hidden">
            {inQueue > 0 ? (
              <>
                <Download className="h-3.5 w-3.5 shrink-0" />
                {t('following.inQueue', { count: inQueue })}
              </>
            ) : playlist.lastError ? (
              <>
                <WarningTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                <span className="truncate" title={playlist.lastError}>{playlist.lastError}</span>
              </>
            ) : null}
          </span>
          <span className="md:text-right">
            {playlist.lastCheckedAt
              ? t('following.syncedAt', { time: formatRelativeTime(playlist.lastCheckedAt) })
              : t('following.waitingFirstSync')}
          </span>
        </div>
      </div>
    </div>
  )
}

type DialogProps = {
  ids: string[]
  onClose: () => void
  onDone: (count: number) => void
}

function DownloadDialog({ ids, onClose, onDone }: DialogProps) {
  const { t } = useTranslation()
  const settings = useAppSettings()
  const [preview, setPreview] = useState<BackfillPreview | null>(null)
  const [quality, setQuality] = useState<QualityPreference | null>(null)
  const { busy, error, run } = useRequest()

  useEffect(() => {
    void run(async () => setPreview(await api.previewPlaylistBackfill(ids)))
    // The selection cannot change while the dialog is open.
  }, [])

  const askQuality = settings?.promptForDownloadQuality
  const chosen = quality ?? settings?.quality ?? 'flac'
  return (
    <DialogBody
      title={
        preview
          ? t('following.bulkDownloadTitle', { count: preview.tracks })
          : t('following.bulkCounting')
      }
      error={error}
      confirmLabel={t('following.downloadMissing')}
      disabled={busy || !preview?.tracks}
      onClose={onClose}
      onConfirm={() =>
        run(async () =>
          onDone((await api.startPlaylistBackfill(ids, askQuality ? chosen : undefined)).tracks),
        )
      }
    >
      <p>{t('following.bulkDownloadBody', { count: ids.length })}</p>
      {preview && preview.alreadyQueued > 0 && (
        <p>{t('following.bulkAlreadyQueued', { count: preview.alreadyQueued })}</p>
      )}
      {preview && preview.notSynced > 0 && (
        <p className="text-amber-500">{t('following.bulkNotSynced', { count: preview.notSynced })}</p>
      )}
      {askQuality && <QualityPicker value={chosen} onChange={setQuality} className="!mt-4 text-ink" />}
    </DialogBody>
  )
}

function FutureOnlyDialog({ ids, onClose, onDone }: DialogProps) {
  const { t } = useTranslation()
  const { busy, error, run } = useRequest()
  return (
    <DialogBody
      title={t('following.futureOnlyTitle', { count: ids.length })}
      error={error}
      confirmLabel={t('following.futureOnly')}
      disabled={busy}
      onClose={onClose}
      onConfirm={() => run(async () => onDone((await api.keepFutureAdditionsOnly(ids)).playlists))}
    >
      <p>{t('following.futureOnlyBody')}</p>
    </DialogBody>
  )
}

function useRequest() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (request: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await request()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

function DialogBody({ title, error, confirmLabel, disabled, onClose, onConfirm, children }: {
  title: string
  error: string | null
  confirmLabel: string
  disabled: boolean
  onClose: () => void
  onConfirm: () => void
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div className="p-[var(--pad-dialog)]">
      <h2 className="text-[19px] font-semibold leading-[26px] md:text-[17px] md:leading-[22px]">{title}</h2>
      <div className="mt-2 space-y-2 text-sm text-quiet">{children}</div>
      {error && <p className="mt-3 text-sm text-rose-500">{error}</p>}
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose}>
          {t('home.cancel')}
        </Button>
        <Button variant="primary" disabled={disabled} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </div>
  )
}
