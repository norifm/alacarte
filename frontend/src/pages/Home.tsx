import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, Pause, XmarkCircle as XCircle } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { api } from '../api/client'
import { useHealth } from '../hooks/useHealth'
import { useQueue } from '../hooks/useQueue'
import { Empty } from '../components/Empty'
import { HealthGlyph } from '../components/HealthPill'
import { QueueItem } from '../components/QueueItem'
import { QueuedJobs } from '../components/QueuedJobs'
import { QueuePausedNotice } from '../components/QueuePausedNotice'
import { PageAction } from '../components/PageAction'
import { PageTitle } from '../components/PageTitle'
import { Sketch } from '../components/Sketch'
import { Button } from '../components/Button'
import { Modal } from '../components/Modal'

export function HomePage() {
  const { t } = useTranslation()
  const { active, recent, loading, backfill, paused } = useQueue()
  const running = active.filter((j) => j.status === 'running')
  const queued = active.filter((j) => j.status === 'queued')
  const pending = active.length + backfill.waiting
  const recentList = recent.slice(0, 50)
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

  const { health, loading: checking } = useHealth()

  return (
    <div className="list-page">
      {/* On a phone the status is here; the dock only speaks up when something is wrong. */}
      <PageTitle aside={<HealthGlyph health={health} loading={checking} className="h-12 w-12 md:hidden" />}>
        {t('home.title')}
      </PageTitle>

      {loading ? (
        <Sketch kind="rows" />
      ) : pending === 0 && recentList.length === 0 && !paused ? (
        <Empty icon={Download} title={t('home.noActiveDownloads')} body={t('home.noRecentDownloads')}>
          <Link to="/search" className="pill small quiet">
            {t('nav.search')}
          </Link>
        </Empty>
      ) : (
        <>
          <QueuePausedNotice />
          <section>
            <div className="section-head">
              <h2 className="section-title">{t('home.active')}</h2>
              {pending > 0 && (
                <div className="list-tools">
                  {/* Once paused, the notice above has the way to go on. */}
                  {!paused && (
                    <PageAction icon={Pause} label={t('queue.pause')} onClick={() => void api.pauseQueue().catch(() => {})} />
                  )}
                  <PageAction icon={XCircle} label={t('home.abortAll')} onClick={() => setConfirmAbortAll(true)} />
                </div>
              )}
            </div>
            {pending === 0 ? (
              <p className="text-sm text-quiet">{t('home.noActiveDownloads')}</p>
            ) : (
              <>
                <div className="rows">
                  {running.map((j) => (
                    <QueueItem key={j.id} job={j} />
                  ))}
                </div>
                <QueuedJobs jobs={queued} />
                {backfill.waiting > 0 && (
                  <p className="py-2 text-[13px] text-quiet">
                    {t('home.backfillWaiting', { count: backfill.waiting })}
                  </p>
                )}
              </>
            )}
          </section>

          {recentList.length > 0 && (
            <section>
              <h2 className="section-title">{t('home.recentlyImported')}</h2>
              <div className="rows">
                {recentList.map((j) => (
                  <QueueItem key={j.id} job={j} />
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
