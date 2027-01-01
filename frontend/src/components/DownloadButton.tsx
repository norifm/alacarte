import { useEffect, useMemo, useState } from 'react'
import { Check, Download, WarningCircle } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import type { Job } from '../api/client'
import { cx } from '../lib/cx'

export type DownloadState = 'idle' | 'queued' | 'running' | 'done' | 'failed'

// Cancelled, or ended with nothing to download (e.g. not released yet):
// neither is shown as a failure.
function isCancelledJob(job: Job | null | undefined) {
  return Boolean(job?.cancelled || job?.unavailable || job?.error === 'Cancelled')
}

function stateFromJob(job: Job): DownloadState {
  if (isCancelledJob(job)) return 'idle'
  if (job.status === 'queued') return 'queued'
  if (job.status === 'running') return 'running'
  if (job.status === 'done') return 'done'
  if (job.status === 'failed') return 'failed'
  return 'idle'
}

type Props = {
  onStart: () => Promise<unknown>
  job?: Job | null
  size?: 'sm' | 'md'
  ariaLabel?: string
  className?: string
  blocked?: boolean
}

export function DownloadButton({
  onStart,
  job,
  size = 'md',
  ariaLabel,
  className = '',
  blocked = false,
}: Props) {
  const { t } = useTranslation()
  const [localState, setLocalState] = useState<DownloadState>('idle')
  const [error, setError] = useState<string | null>(null)
  const [ignoredFailedJobId, setIgnoredFailedJobId] = useState<string | null>(null)

  const state: DownloadState = useMemo(() => {
    if (job && !(job.status === 'failed' && job.id === ignoredFailedJobId)) {
      return stateFromJob(job)
    }
    return localState
  }, [ignoredFailedJobId, job, localState])

  useEffect(() => {
    if (!job) return
    if (job.id !== ignoredFailedJobId && job.status !== 'failed') {
      setIgnoredFailedJobId(null)
    }
    if (job.status !== 'queued' && job.status !== 'running') {
      setLocalState('idle')
      if (isCancelledJob(job)) setError(null)
    }
  }, [ignoredFailedJobId, job?.id, job?.status, job?.cancelled, job?.error])

  useEffect(() => {
    if (!job || job.status !== 'failed' || isCancelledJob(job) || job.id === ignoredFailedJobId) return
    setError(job.error || job.message || t('downloadButton.failed'))
    const timer = window.setTimeout(() => {
      setLocalState('idle')
      setError(null)
      setIgnoredFailedJobId(job.id)
    }, 3000)
    return () => window.clearTimeout(timer)
  }, [ignoredFailedJobId, job?.id, job?.status, job?.cancelled, job?.error, job?.message])

  const handleClick = async (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (state === 'queued' || state === 'running') return
    if (blocked || state === 'done') return
    setLocalState('queued')
    setError(null)
    try {
      const started = await onStart()
      if (started === false) {
        setLocalState('idle')
      }
    } catch (err: any) {
      setLocalState('failed')
      setError(err?.message || t('downloadButton.failed'))
      setTimeout(() => {
        setLocalState('idle')
        setError(null)
      }, 3000)
    }
  }

  const title =
    blocked
      ? t('downloadButton.alreadyInLibrary')
      : state === 'done'
      ? t('downloadButton.downloaded')
      : state === 'failed'
        ? error || t('downloadButton.failed')
        : state === 'running'
          ? t('downloadButton.downloading')
          : state === 'queued'
            ? t('downloadButton.queued')
            : t('downloadButton.download')

  const under = !blocked && (state === 'queued' || state === 'running')

  // On a cover (md) it floats on the chrome's glass; in a row (sm) it is a bare glyph. It stays in sight for as
  // long as there is something to tell.
  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={!blocked && state === 'idle' ? ariaLabel ?? title : title}
      data-hint={title}
      disabled={blocked || state === 'done' || under}
      className={cx(
        'glyph disabled:!opacity-100 disabled:cursor-default',
        size === 'sm' ? 'row-tool' : 'chrome h-[34px] w-[34px]',
        (blocked || state !== 'idle') && 'shown',
        (blocked || state === 'done') && '!text-on',
        under && '!text-accent',
        !blocked && state === 'failed' && '!text-rose-500',
        className,
      )}
    >
      {under ? (
        <Ring percent={state === 'running' && job ? Math.min(100, Math.max(0, job.progress)) : null} />
      ) : blocked || state === 'done' ? (
        <Check className="h-[18px] w-[18px]" />
      ) : state === 'failed' ? (
        <WarningCircle className="h-[18px] w-[18px]" />
      ) : (
        <Download className="h-[18px] w-[18px]" />
      )}
    </button>
  )
}

// How far it is, or a short arc going round while that is not known.
function Ring({ percent }: { percent: number | null }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" strokeWidth="2" className={cx('h-5 w-5', percent === null && 'animate-spin')} aria-hidden>
      <circle cx="10" cy="10" r="9" stroke="var(--seek-track)" />
      <circle
        cx="10"
        cy="10"
        r="9"
        stroke="currentColor"
        pathLength={100}
        strokeDasharray="100 100"
        strokeDashoffset={100 - (percent ?? 25)}
        strokeLinecap="round"
        transform="rotate(-90 10 10)"
        className="transition-[stroke-dashoffset] duration-300 ease-snappy"
      />
    </svg>
  )
}
