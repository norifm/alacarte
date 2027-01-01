import { useMemo, useState } from 'react'
import { Download, MusicNote, Pause, Playlist, Refresh, XmarkCircle } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { api } from '../api/client'
import { useQueue } from '../hooks/useQueue'
import { useRetry } from '../hooks/useRetry'
import { formatRelativeTime, stripYear } from '../lib/format'
import { canRetry, groupJobs, groupName, isCancelled, wentWrong, type JobGroup } from '../lib/jobs'
import { Button } from '../components/Button'
import { Empty } from '../components/Empty'
import { ListRow, Picture } from '../components/ListRow'
import { Messages } from '../components/Messages'
import { Modal } from '../components/Modal'
import { PageAction } from '../components/PageAction'
import { PageTitle } from '../components/PageTitle'
import { QueueItem } from '../components/QueueItem'
import { QueuedJobs } from '../components/QueuedJobs'
import { QueuePausedNotice } from '../components/QueuePausedNotice'
import { ResolvedMediaLink } from '../components/ResolvedMediaLink'
import { Sketch } from '../components/Sketch'

const HISTORY_SHOWN = 60

export function QueuePage() {
  const { t } = useTranslation()
  const { active, recent, loading, backfill, paused } = useQueue()
  const { retry, busy, error, dismiss } = useRetry()
  const running = active.filter((j) => j.status === 'running')
  const queued = active.filter((j) => j.status === 'queued')
  const pending = active.length + backfill.waiting
  const history = useMemo(() => groupJobs(recent.filter((job) => !isCancelled(job))).slice(0, HISTORY_SHOWN), [recent])
  const [confirmAbortAll, setConfirmAbortAll] = useState(false)
  const [abortingAll, setAbortingAll] = useState(false)

  const abortAll = async () => {
    setAbortingAll(true)
    try {
      await api.cancelAll()
      setConfirmAbortAll(false)
    } catch {
      // The dialog stays, so it can be pressed again.
    } finally {
      setAbortingAll(false)
    }
  }

  return (
    <div className="list-page">
      <Messages of={[error && { key: 'error', text: error, onDismiss: dismiss, bad: true }]} />
      <PageTitle
        aside={
          pending > 0 && (
            <>
              {/* Once paused, the notice under the title has the way to go on. */}
              {!paused && (
                <PageAction icon={Pause} label={t('queue.pause')} onClick={() => void api.pauseQueue().catch(() => {})} />
              )}
              <PageAction icon={XmarkCircle} label={t('home.abortAll')} onClick={() => setConfirmAbortAll(true)} />
            </>
          )
        }
      >
        {t('queue.title')}
      </PageTitle>

      {loading ? (
        <Sketch kind="rows" />
      ) : pending === 0 && history.length === 0 && !paused ? (
        <Empty icon={Download} title={t('home.noActiveDownloads')} body={t('home.noRecentDownloads')} />
      ) : (
        <>
          <QueuePausedNotice />
          {pending > 0 && (
            <section>
              <div className="rows">
                {running.map((j) => (
                  <QueueItem key={j.id} job={j} />
                ))}
              </div>
              <QueuedJobs jobs={queued} />
              {backfill.waiting > 0 && (
                <p className="py-2 text-[13px] text-quiet">{t('home.backfillWaiting', { count: backfill.waiting })}</p>
              )}
            </section>
          )}
          {history.length > 0 && (
            <section>
              <h2 className="section-title">{t('queue.history')}</h2>
              <div className="rows">
                {history.map((group) => (
                  <HistoryRow key={group.key} group={group} busy={busy} onRetry={retry} />
                ))}
              </div>
            </section>
          )}
        </>
      )}

      <Modal
        open={confirmAbortAll}
        onClose={() => {
          if (!abortingAll) setConfirmAbortAll(false)
        }}
        title={t('home.abortConfirmTitle', { count: pending })}
        actions={
          <>
            <Button onClick={() => setConfirmAbortAll(false)} disabled={abortingAll}>
              {t('home.cancel')}
            </Button>
            <Button onClick={abortAll} disabled={abortingAll || pending === 0}>
              {abortingAll ? t('home.aborting') : t('home.abortAll')}
            </Button>
          </>
        }
      >
        <p>{t('home.abortConfirmBody')}</p>
      </Modal>
    </div>
  )
}

// An album once, however many of its tracks came one by one.
function HistoryRow({ group, busy, onRetry }: {
  group: JobGroup
  busy: boolean
  onRetry: (jobs: JobGroup['jobs']) => void
}) {
  const { t } = useTranslation()
  const { jobs } = group
  const [job] = jobs
  const name = groupName(group)
  const failed = jobs.filter((j) => j.status === 'failed' && !j.unavailable)
  const again = jobs.filter(canRetry)
  const playlist = job.kind === 'playlist'
  const wrong = jobs.find(wentWrong)
  const what = failed.length
    ? failed[0].error || failed[0].message
    : jobs.length > 1
      ? t('library.tracks', { count: jobs.length })
      : job.message
  const link = { kind: 'album', artistId: job.artistId, artistName: job.artist, albumId: job.albumId, albumName: name } as const
  return (
    <ListRow
      art={
        <span className="row-art plate">
          <Picture src={job.artworkUrl} fallback={playlist ? <Playlist /> : <MusicNote />} />
        </span>
      }
      title={playlist ? name : <ResolvedMediaLink {...link}>{stripYear(name)}</ResolvedMediaLink>}
      by={job.artist}
      more={
        <>
          <span className={failed.length ? 'text-rose-500' : wrong ? 'text-amber-500' : undefined}>{what}</span>
          {` · ${formatRelativeTime(job.updatedAt)}`}
        </>
      }
      end={
        again.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onRetry(again)}
            aria-label={t('home.tryAgain')}
            data-hint=""
            className="glyph row-tool shown"
          >
            <Refresh />
          </button>
        )
      }
    />
  )
}
