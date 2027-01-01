import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, WarningCircle } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import i18n from '../i18n'
import type { HealthReport } from '../api/client'
import { PageTitle } from '../components/PageTitle'
import { ProgressBar } from '../components/ProgressBar'
import { cx } from '../lib/cx'
import { formatPercent } from '../lib/format'
import {
  useActivityFeed,
  type ActivityFeedItem,
  type ActivitySeverity,
} from '../hooks/useActivityFeed'
import { useHealth } from '../hooks/useHealth'

export function StatusPage() {
  const { t } = useTranslation()
  const { health, loading: healthLoading } = useHealth(10000)
  const {
    loading,
    streamStatus,
    feedItems,
    terminalLines,
    activeJobs,
    recentFailures,
    latestEventAt,
  } = useActivityFeed()
  const terminalRef = useRef<HTMLDivElement | null>(null)
  const [followLogs, setFollowLogs] = useState(true)

  useEffect(() => {
    const node = terminalRef.current
    if (!node || !followLogs) return
    node.scrollTop = node.scrollHeight
  }, [followLogs, terminalLines.length])

  const healthRows = useMemo(() => buildHealthRows(health), [health])

  const handleTerminalScroll = () => {
    const node = terminalRef.current
    if (!node) return
    const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight
    setFollowLogs(distanceFromBottom < 48)
  }

  const lastEvent = latestEventAt
    ? t('status.lastEvent', { time: formatRelativeTime(latestEventAt) })
    : t('status.noEventsYet')

  return (
    <div className="plates">
      <PageTitle>{t('status.title')}</PageTitle>

      <div className="xl:grid xl:grid-cols-2 xl:items-start xl:gap-x-6">
        <div className="min-w-0">
          <h2 className="group-label">{t('status.systemHealth')}</h2>
          <div className="grouped">
            <div className="group-row" role="status">
              <span className="words">
                <span>{t('status.backendStream')}</span>
                <span className="sub">{lastEvent}</span>
              </span>
              <span className={cx('value', streamStatus === 'reconnecting' && '!text-amber-500')}>
                {streamLabel(streamStatus)}
              </span>
            </div>
            {healthLoading || !health ? (
              <div className="group-row text-quiet">{t('status.checkingSystemStatus')}</div>
            ) : (
              healthRows.map((row) => (
                <div key={row.label} className="group-row">
                  <span className="words">
                    <span>{row.label}</span>
                    {!row.ok && (
                      <span className="sub !text-rose-500">{row.hint || row.error || t('status.unavailable')}</span>
                    )}
                  </span>
                  {row.ok ? (
                    <Check className="text-on" role="img" aria-label={t('status.working')} />
                  ) : (
                    <WarningCircle className="text-rose-500" role="img" aria-label={t('status.unavailable')} />
                  )}
                </div>
              ))
            )}
          </div>

          <h2 className="group-label">{t('status.activeWork')}</h2>
          <div className="grouped">
            {loading ? (
              <div className="group-row text-quiet">{t('status.loadingRecentJobState')}</div>
            ) : activeJobs.length === 0 ? (
              <div className="group-row text-quiet">{t('status.noActiveJobs')}</div>
            ) : (
              activeJobs.slice(0, 6).map((job) => {
                const state = job.status === 'queued' ? t('status.queued') : t('status.running')
                return (
                  <div key={job.id} className="group-row block-row">
                    <div className="flex items-center gap-3">
                      <span className="words">
                        <span className="truncate">{job.albumTitle}</span>
                        <span className="sub truncate">
                          {[job.artist, job.message || job.currentTrack].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <span className="value tabular-nums">
                        {job.status === 'running' && job.progress > 0 ? formatPercent(job.progress) : state}
                      </span>
                    </div>
                    {job.status === 'running' && <ProgressBar value={job.progress} />}
                  </div>
                )
              })
            )}
            {activeJobs.length > 6 && (
              <div className="group-row text-quiet">{t('status.moreJobs', { count: activeJobs.length - 6 })}</div>
            )}
            <div className="group-row">
              <span className="words">
                <span>{t('status.recentFailures')}</span>
                {recentFailures[0]?.error && <span className="sub !text-rose-500">{recentFailures[0].error}</span>}
              </span>
              <span className="value tabular-nums">{recentFailures.length}</span>
            </div>
          </div>

          <h2 className="group-label">{t('status.activityFeed')}</h2>
          <div className="grouped">
            {feedItems.length === 0 ? (
              <div className="group-row text-quiet">{t('status.noActivityYet')}</div>
            ) : (
              feedItems.map((item) => <FeedRow key={item.id} item={item} />)
            )}
          </div>
        </div>

        <div className="min-w-0 xl:sticky xl:top-[calc(var(--top-h)-22px)]">
          <h2 className="group-label">{t('status.backendLog')}</h2>
          <div className="grouped relative">
            <div
              ref={terminalRef}
              onScroll={handleTerminalScroll}
              tabIndex={0}
              role="log"
              aria-label={t('status.backendLog')}
              className="h-[min(68dvh,760px)] overflow-y-auto overscroll-contain px-3.5 py-2 md:px-4"
            >
              {terminalLines.length === 0 ? (
                <div className="grid h-full place-items-center text-center text-quiet">
                  {t('status.waitingForBackendEvents')}
                </div>
              ) : (
                terminalLines.map((line) => (
                  <div key={line.id} className="py-1.5">
                    <div className="text-xs leading-4 text-quiet">
                      {formatClockTime(line.ts)} ·{' '}
                      <span className={line.channel === 'stderr' ? 'text-rose-500' : undefined}>{line.channel}</span>
                      {line.source && ` · ${line.source}`}
                    </div>
                    <div className={cx('font-mono text-[12.5px] leading-5', severityClassName(line.severity))}>{line.text}</div>
                  </div>
                ))
              )}
            </div>
            {!followLogs && (
              <button
                type="button"
                onClick={() => {
                  setFollowLogs(true)
                  if (terminalRef.current) {
                    terminalRef.current.scrollTop = terminalRef.current.scrollHeight
                  }
                }}
                className="pill small absolute bottom-3.5 left-1/2 -translate-x-1/2"
              >
                {t('status.jumpToLatest')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function FeedRow({ item }: { item: ActivityFeedItem }) {
  const under =
    (item.jobStatus === 'queued' || item.jobStatus === 'running') &&
    typeof item.progress === 'number' &&
    item.progress > 0 &&
    item.progress < 100
  return (
    <div className="group-row block-row">
      <div className="flex items-baseline gap-3">
        <span className="words">
          <span>{item.title}</span>
          {item.detail && (
            <span
              className={cx(
                'sub',
                item.severity === 'error' && '!text-rose-500',
                item.severity === 'warning' && '!text-amber-500',
              )}
            >
              {item.detail}
            </span>
          )}
        </span>
        <span className="value tabular-nums">{formatRelativeTime(item.ts)}</span>
      </div>
      {under && <ProgressBar value={item.progress!} label={formatPercent(item.progress!)} />}
    </div>
  )
}

function buildHealthRows(health: HealthReport | null) {
  if (!health) return []

  const wrapperAllDown =
    !health.wrapper.decrypt.ok &&
    !health.wrapper.m3u8.ok &&
    !health.wrapper.account.ok

  const items: Array<{ label: string; ok: boolean; error?: string | null; hint?: string }> = [
    {
      label: i18n.t('status.appleMusicToken'),
      ok: health.appleToken.ok,
      error: health.appleToken.error,
    },
  ]

  if (wrapperAllDown) {
    items.push({
      label: i18n.t('status.appleMusicWrapper'),
      ok: false,
      hint: i18n.t('status.wrapperOfflineHint'),
    })
  } else {
    items.push(
      {
        label: i18n.t('status.decryptionWrapper'),
        ok: health.wrapper.decrypt.ok,
        error: health.wrapper.decrypt.error,
      },
      {
        label: i18n.t('status.m3u8StreamService'),
        ok: health.wrapper.m3u8.ok,
        error: health.wrapper.m3u8.error,
      },
      {
        label: i18n.t('status.accountService'),
        ok: health.wrapper.account.ok,
        error: health.wrapper.account.error,
      },
    )
  }

  items.push({
    label: i18n.t('status.musicPath', { path: health.music.path }),
    ok: health.music.ok,
    error: health.music.error,
  })

  return items
}

function streamLabel(status: 'connecting' | 'open' | 'reconnecting') {
  if (status === 'open') return i18n.t('status.streamLive')
  if (status === 'reconnecting') return i18n.t('status.streamReconnecting')
  return i18n.t('status.streamConnecting')
}

function severityClassName(severity: ActivitySeverity) {
  if (severity === 'error') return 'break-words text-rose-500'
  if (severity === 'warning') return 'break-words text-amber-500'
  return 'break-words text-white'
}

function formatRelativeTime(ts: number) {
  const diff = Date.now() - ts
  if (diff < 10_000) return i18n.t('status.relativeJustNow')
  if (diff < 60_000) return i18n.t('status.relativeSecondsAgo', { count: Math.round(diff / 1000) })
  if (diff < 3_600_000) return i18n.t('status.relativeMinutesAgo', { count: Math.round(diff / 60_000) })
  if (diff < 86_400_000) return i18n.t('status.relativeHoursAgo', { count: Math.round(diff / 3_600_000) })
  return formatClockTime(ts)
}

function formatClockTime(ts: number) {
  return new Intl.DateTimeFormat([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(ts)
}
