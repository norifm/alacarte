import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  api,
  type ArtistBackfillStatus,
  type LyricsBackfillStatus,
  type TagBackfillStatus,
} from '../../api/client'
import { Button } from '../../components/Button'
import { Modal } from '../../components/Modal'
import { ProgressBar } from '../../components/ProgressBar'
import { useWaitLabel } from '../../hooks/useWaitLabel'
import { BlockRow, OpenRow, Words, type Flash } from './rows'

type BackfillStatusBase = {
  running: boolean
  phase?: 'idle' | 'scanning' | 'matching' | 'waiting' | 'done'
  scanned: number
  total: number
  albumsDone?: number
  albumsTotal?: number
  appleCalls?: number
  waitingUntil?: number | null
  current: string | null
  finishedAt: number | null
  stopRequested: boolean
}

// A job over the whole library: its row asks before starting it, then shows how far it is.
function BackfillRow<S extends BackfillStatusBase>({
  flash,
  description,
  actionLabel,
  confirmTitle,
  startedMessage,
  load,
  start: startRun,
  stop: stopRun,
  counts,
}: {
  flash: Flash
  description: string
  actionLabel: string
  confirmTitle: string
  startedMessage: string
  load: () => Promise<S>
  start: () => Promise<S>
  stop: () => Promise<unknown>
  counts: (status: S, finished: boolean) => Array<string | false>
}) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<S | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(() => {
    load().then(setStatus).catch(() => {})
  }, [load])

  useEffect(() => {
    refresh()
  }, [refresh])

  useEffect(() => {
    if (!status?.running) return
    const timer = setInterval(refresh, 2000)
    return () => clearInterval(timer)
  }, [status?.running, refresh])

  const start = async () => {
    setBusy(true)
    setError(null)
    try {
      setStatus(await startRun())
      setConfirmOpen(false)
      flash(startedMessage)
    } catch (err: any) {
      setError(err?.message || t('settings.failedToStartBackfill'))
      setConfirmOpen(false)
    } finally {
      setBusy(false)
    }
  }

  const stop = async () => {
    setBusy(true)
    try {
      await stopRun()
    } catch {}
    setBusy(false)
    refresh()
  }

  const running = Boolean(status?.running)
  const waitLabel = useWaitLabel(running ? status?.waitingUntil : null)
  const pct =
    status && status.total > 0
      ? Math.min(100, Math.round((status.scanned / status.total) * 100))
      : 0

  const shownCounts = (finished: boolean) => counts(status!, finished).filter(Boolean).join(' · ')

  if (running) {
    return (
      <BlockRow>
        <div className="flex items-center gap-3">
          <Words label={actionLabel} />
          <button type="button" onClick={stop} disabled={busy || status!.stopRequested} className="pill small quiet">
            {status!.stopRequested ? t('settings.stopping') : t('settings.stopBackfill')}
          </button>
        </div>
        <ProgressBar
          value={status!.phase === 'scanning' ? 0 : pct}
          label={
            status!.phase === 'scanning'
              ? t('settings.backfillScanning', { count: status!.total })
              : t('settings.backfillProgress', { pct, scanned: status!.scanned, total: status!.total })
          }
        />
        <div className="sub space-y-1">
          {status!.waitingUntil && (
            <div className="text-amber-500">{t('settings.backfillWaitingApple', { time: waitLabel })}</div>
          )}
          {!!status!.albumsTotal && (
            <div>
              {t('settings.backfillAlbums', {
                done: status!.albumsDone ?? 0,
                total: status!.albumsTotal,
                calls: status!.appleCalls ?? 0,
              })}
            </div>
          )}
          <div>{shownCounts(false)}</div>
          {status!.current && <div className="truncate" title={status!.current}>{status!.current}</div>}
          {status!.stopRequested && <div>{t('settings.stoppingAfterCurrentFile')}</div>}
        </div>
      </BlockRow>
    )
  }

  return (
    <>
      <OpenRow
        label={actionLabel}
        sub={
          <>
            {description}
            {status?.finishedAt && <span className="mt-1 block">{shownCounts(true)}</span>}
            {error && <span className="mt-1 block text-rose-500">{error}</span>}
          </>
        }
        onClick={() => setConfirmOpen(true)}
      />
      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={confirmTitle}
        actions={
          <>
            <Button onClick={() => setConfirmOpen(false)} disabled={busy}>{t('settings.cancel')}</Button>
            <Button onClick={start} disabled={busy} autoFocus>
              {busy ? t('settings.starting') : t('settings.startBackfill')}
            </Button>
          </>
        }
      />
    </>
  )
}

export function TagBackfillRow({ flash }: { flash: Flash }) {
  const { t } = useTranslation()
  return (
    <BackfillRow<TagBackfillStatus>
      flash={flash}
      description={t('settings.libraryTagsDescription')}
      actionLabel={t('settings.backfillLibraryTags')}
      confirmTitle={t('settings.scanLibraryForMissingTags')}
      startedMessage={t('settings.tagBackfillStarted')}
      load={api.tagBackfillStatus}
      start={() => api.startTagBackfill(false)}
      stop={api.stopTagBackfill}
      counts={(s, finished) => [
        finished ? t('settings.lastRunStamped', { count: s.stamped }) : t('settings.stampedCount', { count: s.stamped }),
        t('settings.alreadyTaggedCount', { count: s.skipped }),
        t('settings.unmatchedCount', { count: s.noMatch }),
        s.failed > 0 && t('settings.failedCount', { count: s.failed }),
      ]}
    />
  )
}

export function LyricsBackfillRow({ flash }: { flash: Flash }) {
  const { t } = useTranslation()
  return (
    <BackfillRow<LyricsBackfillStatus>
      flash={flash}
      description={t('settings.lyricsBackfillDescription')}
      actionLabel={t('settings.backfillLyrics')}
      confirmTitle={t('settings.scanLibraryForMissingLyrics')}
      startedMessage={t('settings.lyricsBackfillStarted')}
      load={api.lyricsBackfillStatus}
      start={api.startLyricsBackfill}
      stop={api.stopLyricsBackfill}
      counts={(s, finished) => [
        finished ? t('settings.lastRunLyricsAdded', { count: s.added }) : t('settings.lyricsAddedCount', { count: s.added }),
        !!s.converted && t('settings.lyricsConvertedCount', { count: s.converted }),
        t('settings.alreadyHaveLyricsCount', { count: s.skipped }),
        t('settings.noAppleLyricsCount', { count: s.noLyrics }),
        t('settings.unmatchedCount', { count: s.noMatch }),
        s.failed > 0 && t('settings.failedCount', { count: s.failed }),
      ]}
    />
  )
}

export function ArtistBackfillRow({ flash }: { flash: Flash }) {
  const { t } = useTranslation()
  return (
    <BackfillRow<ArtistBackfillStatus>
      flash={flash}
      description={t('settings.artistBackfillDescription')}
      actionLabel={t('settings.backfillArtists')}
      confirmTitle={t('settings.scanLibraryForArtistCredits')}
      startedMessage={t('settings.artistBackfillStarted')}
      load={api.artistBackfillStatus}
      start={api.startArtistBackfill}
      stop={api.stopArtistBackfill}
      counts={(s, finished) => [
        finished ? t('settings.lastRunArtistsUpdated', { count: s.updated }) : t('settings.artistsUpdatedCount', { count: s.updated }),
        t('settings.alreadyCorrectCount', { count: s.skipped }),
        t('settings.unmatchedCount', { count: s.noMatch }),
        s.failed > 0 && t('settings.failedCount', { count: s.failed }),
      ]}
    />
  )
}
