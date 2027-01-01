import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, type LibraryMovePreview, type LibraryMoveStatus } from '../../api/client'
import { Button } from '../../components/Button'
import { Modal } from '../../components/Modal'
import { ProgressBar } from '../../components/ProgressBar'
import { useEventStream } from '../../hooks/useEventStream'
import { pathTemplateErrorFromCode } from '../../lib/pathTemplate'
import { BlockRow, Words } from './rows'

function moveErrorText(t: (key: string) => string, err: { code?: string | null; message?: string }) {
  const code = err?.code || ''
  if (code === 'libraryMove.busy') return t('settings.moveLibraryBusy')
  if (code === 'libraryMove.running') return t('settings.moveLibraryRunning')
  if (code === 'libraryMove.nothingToUndo') return t('settings.moveLibraryNothingToUndo')
  const pathCode = pathTemplateErrorFromCode(code)
  if (pathCode) return t(`settings.pathTemplateErrors.${pathCode}`)
  return err?.message || t('settings.failed')
}

function skipReason(t: (key: string, opts?: Record<string, unknown>) => string, reason: string) {
  const key = `settings.moveSkip.${reason}`
  const text = t(key)
  return text === key ? reason : text
}

export function LibraryMoveDialog({
  request,
  onClose,
  onStarted,
}: {
  request: { pathTemplate: string; primaryAlbumArtist: boolean } | null
  onClose: () => void
  onStarted: () => void
}) {
  const { t } = useTranslation()
  const [preview, setPreview] = useState<LibraryMovePreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!request) {
      setPreview(null)
      setError(null)
      return
    }
    let cancelled = false
    setPreview(null)
    setError(null)
    api
      .previewLibraryMove(request)
      .then((next) => {
        if (!cancelled) setPreview(next)
      })
      .catch((err: any) => {
        if (!cancelled) setError(moveErrorText(t, err))
      })
    return () => {
      cancelled = true
    }
  }, [request, t])

  const confirm = async () => {
    if (!request) return
    setBusy(true)
    setError(null)
    try {
      await api.startLibraryMove(request)
      onStarted()
    } catch (err: any) {
      setError(moveErrorText(t, err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={Boolean(request)}
      onClose={onClose}
      title={t('settings.moveLibraryTitle')}
      className="!max-w-[36rem]"
      actions={
        <>
          <Button onClick={onClose} disabled={busy}>{t('settings.cancel')}</Button>
          <Button onClick={confirm} disabled={busy || !preview || Boolean(error)}>
            {busy ? t('settings.starting') : t('settings.moveLibraryConfirm')}
          </Button>
        </>
      }
    >
      {preview && (
        <>
          <div className="space-y-1">
            {preview.samples.map((sample) => (
              <div key={sample.kind} className="break-words text-[14px]">{sample.path}</div>
            ))}
          </div>
          <p>
            {preview.move === 0
              ? t('settings.moveLibraryNone')
              : t('settings.moveLibraryCounts', { move: preview.move, inPlace: preview.inPlace })}
            {preview.skipped > 0 && ` · ${t('settings.moveLibrarySkipped', { count: preview.skipped })}`}
          </p>
          {preview.skipped > 0 && (
            <div className="text-[13px] leading-[17px] text-quiet">
              {preview.skippedItems.map((item) => (
                <div key={`${item.path}:${item.reason}`} className="truncate" title={item.path}>
                  {item.path} · {skipReason(t, item.reason)}
                </div>
              ))}
            </div>
          )}
          {preview.navidrome.losesPlays && (
            <p className="!text-amber-500">{t('settings.moveLibraryNavidrome', { version: preview.navidrome.version })}</p>
          )}
          {preview.navidrome.versionUnknown && (
            <p className="!text-amber-500">{t('settings.moveLibraryNavidromeUnknown')}</p>
          )}
          {preview.navidrome.retagLosesPlays && (
            <p className="!text-amber-500">{t('settings.moveLibraryNavidromeRetag')}</p>
          )}
        </>
      )}
      {!preview && !error && <p>{t('settings.moveLibraryPlanning')}</p>}
      {error && <p className="!text-rose-500">{error}</p>}
    </Modal>
  )
}

export function LibraryMoveRow({
  epoch,
  onRunning,
  onSettled,
}: {
  epoch: number
  onRunning: (running: boolean) => void
  onSettled: () => void
}) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<LibraryMoveStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const onRunningRef = useRef(onRunning)
  const onSettledRef = useRef(onSettled)
  const wasRunning = useRef(false)
  onRunningRef.current = onRunning
  onSettledRef.current = onSettled

  const refresh = useCallback(() => {
    api.libraryMoveStatus().then(setStatus).catch(() => {})
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh, epoch])

  useEventStream((type, data) => {
    if (type !== 'library.move.progress') return
    setStatus(data)
  })

  useEffect(() => {
    const running = Boolean(status?.running)
    onRunningRef.current(running)
    if (wasRunning.current && !running) onSettledRef.current()
    wasRunning.current = running
  }, [status?.running])

  useEffect(() => {
    if (!status?.running) return
    const timer = setInterval(refresh, 2000)
    return () => clearInterval(timer)
  }, [status?.running, refresh])

  if (!status || (!status.running && !status.canUndo)) return null

  const pct = status.total > 0 ? Math.min(100, Math.round((status.scanned / status.total) * 100)) : 0
  const label =
    status.phase === 'planning'
      ? t('settings.moveLibraryPlanning')
      : status.phase === 'waiting'
        ? t('settings.moveLibraryWaiting')
        : status.phase === 'playlists'
          ? t('settings.moveLibraryPlaylists')
          : status.phase === 'scanning'
            ? t('settings.moveLibraryScanning')
            : t('settings.moveLibraryProgress', { pct, scanned: status.scanned, total: status.total })

  const stop = async () => {
    setBusy(true)
    try {
      await api.stopLibraryMove()
    } catch {}
    setBusy(false)
    refresh()
  }

  const undo = async () => {
    setBusy(true)
    setError(null)
    try {
      setStatus(await api.undoLibraryMove())
    } catch (err: any) {
      setError(moveErrorText(t, err))
    } finally {
      setBusy(false)
    }
  }

  const counts = [
    t('settings.moveLibraryMoved', { count: status.moved }),
    t('settings.moveLibraryInPlace', { count: status.inPlace }),
    status.skipped > 0 && t('settings.moveLibrarySkipped', { count: status.skipped }),
    status.failed > 0 && t('settings.moveLibraryFailed', { count: status.failed }),
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <BlockRow>
      <div className="flex items-center gap-3">
        <Words label={status.running ? label : counts} sub={status.running ? counts : undefined} />
        {status.running ? (
          <button type="button" onClick={stop} disabled={busy || status.stopRequested} className="pill small quiet">
            {status.stopRequested ? t('settings.stopping') : t('settings.moveLibraryStop')}
          </button>
        ) : (
          <button type="button" onClick={undo} disabled={busy} className="pill small quiet">
            {t('settings.moveLibraryUndo')}
          </button>
        )}
      </div>
      {status.running && <ProgressBar value={status.phase === 'moving' ? pct : 0} />}
      {status.running && status.current && <div className="sub truncate" title={status.current}>{status.current}</div>}
      {status.running && status.stopRequested && <div className="sub">{t('settings.stoppingAfterCurrentFile')}</div>}
      {!status.running && status.skippedItems.length > 0 && (
        <div className="sub">
          {status.skippedItems.slice(0, 4).map((item) => (
            <div key={`${item.path}:${item.reason}`} className="truncate" title={item.path}>
              {item.path} · {skipReason(t, item.reason)}
            </div>
          ))}
        </div>
      )}
      {error && <div className="sub !text-rose-500">{error}</div>}
    </BlockRow>
  )
}
