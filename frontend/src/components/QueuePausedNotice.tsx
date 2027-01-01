import { useState } from 'react'
import { Pause, Play, Refresh, WarningTriangle } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { api } from '../api/client'
import { useQueue } from '../hooks/useQueue'
import { Button } from './Button'

// Why nothing is downloading, and the way to go on. A queue that stopped on an
// outage offers the downloads that failed in it first.
export function QueuePausedNotice() {
  const { t } = useTranslation()
  const { active, backfill, paused, interruption } = useQueue()
  const [busy, setBusy] = useState(false)
  if (!paused) return null

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await action()
    } catch {
      // The notice stays, so the button can be pressed again.
    } finally {
      setBusy(false)
    }
  }

  const waiting = active.filter((j) => j.status === 'queued').length + backfill.waiting
  const failed = interruption?.failed ?? 0
  const Icon = interruption ? WarningTriangle : Pause

  return (
    <div className="grouped mb-[var(--gap-section)] flex flex-col gap-3 p-4 md:flex-row md:items-center" role="status">
      <Icon className={interruption ? 'h-5 w-5 shrink-0 text-amber-500' : 'h-5 w-5 shrink-0 text-quiet'} />
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-medium">
          {interruption ? t(`queue.interrupted.${interruption.service}`) : t('queue.pausedNotice')}
        </div>
        <div className="text-[13px] text-quiet">
          {failed > 0 && `${t('queue.failedCount', { count: failed })} · `}
          {t('queue.waitingCount', { count: waiting })}
        </div>
        {interruption && (
          <div className="truncate text-[13px] text-quiet" title={interruption.error}>
            {interruption.error}
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant={failed > 0 ? 'ghost' : 'accent'}
          disabled={busy}
          onClick={() => run(api.resumeQueue)}
        >
          {failed === 0 && <Play />}
          {t('queue.resume')}
        </Button>
        {failed > 0 && (
          <Button variant="primary" disabled={busy} onClick={() => run(api.retryFailedAndResume)}>
            <Refresh />
            {t('queue.retryFailed')}
          </Button>
        )}
      </div>
    </div>
  )
}
