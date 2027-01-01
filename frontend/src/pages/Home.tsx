import { useState } from 'react'
import {
  CheckCircle as CheckCircle2,
  WarningCircle as AlertCircle,
  RefreshDouble as Loader2,
  XmarkCircle as XCircle,
} from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { api } from '../api/client'
import { useQueue } from '../hooks/useQueue'
import { QueueItem } from '../components/QueueItem'
import { QueuePausedNotice } from '../components/QueuePausedNotice'
import { PageTitle } from '../components/PageTitle'
import { Dots } from '../components/Dots'
import { Button } from '../components/Button'
import { Modal } from '../components/Modal'

export function HomePage() {
  const { t } = useTranslation()
  const { active, recent, loading, backfill } = useQueue()
  const pending = active.length + backfill.waiting
  const recentList = recent.slice(0, 50)
  const [confirmAbortAll, setConfirmAbortAll] = useState(false)
  const [abortingAll, setAbortingAll] = useState(false)

  return (
    <div className="flex w-full flex-col gap-[var(--gap-section)]">
      <PageTitle>{t('home.title')}</PageTitle>

      {loading ? (
        <div className="flex justify-center py-16">
          <Dots />
        </div>
      ) : (
        <div className="flex flex-col gap-[var(--gap-section)]">
          <QueuePausedNotice />
          <section>
            <div className="mb-[var(--gap-row)] flex min-h-11 items-center justify-between gap-3">
              <h2 className="section-title !mb-0">
                <Loader2 /> {t('home.active')}
              </h2>
              {pending > 0 && (
                <Button variant="ghost" onClick={() => setConfirmAbortAll(true)} className="!text-rose-500">
                  <XCircle />
                  {t('home.abortAll')}
                </Button>
              )}
            </div>
            {pending === 0 ? (
              <p className="py-2 text-[15px] text-quiet">
                {t('home.noActiveDownloads')}
              </p>
            ) : (
              <div className="rows">
                {active.map((j) => (
                  <QueueItem key={j.id} job={j} />
                ))}
                {backfill.waiting > 0 && (
                  <p className="px-2 py-2 text-[13px] text-quiet">
                    {t('home.backfillWaiting', { count: backfill.waiting })}
                  </p>
                )}
              </div>
            )}
          </section>

          <section>
            <h2 className="section-title">
              <CheckCircle2 /> {t('home.recentlyImported')}
            </h2>
            {recentList.length === 0 ? (
              <p className="flex items-center gap-2 py-2 text-[15px] text-quiet">
                <AlertCircle className="h-4 w-4" />
                {t('home.noRecentDownloads')}
              </p>
            ) : (
              <div className="rows">
                {recentList.map((j) => (
                  <QueueItem key={j.id} job={j} />
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      <Modal
        open={confirmAbortAll}
        onClose={() => {
          if (!abortingAll) setConfirmAbortAll(false)
        }}
        className="max-w-md p-[var(--pad-dialog)]"
        label={t('home.confirmAbortAllLabel')}
        placement="center"
      >
        <div className="space-y-4">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.06em] text-rose-500">
            <XCircle className="h-3.5 w-3.5" />
            {t('home.abortDownloadsBadge')}
          </div>
          <h3 className="text-[19px] font-semibold leading-[26px] md:text-[17px] md:leading-[22px]">
            {t('home.abortConfirmTitle', { count: pending })}
          </h3>
          <p className="text-sm text-quiet">
            {t('home.abortConfirmBody')}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmAbortAll(false)} disabled={abortingAll}>
              {t('home.cancel')}
            </Button>
            <Button
              onClick={async () => {
                setAbortingAll(true)
                try {
                  await api.cancelAll()
                  setConfirmAbortAll(false)
                } finally {
                  setAbortingAll(false)
                }
              }}
              disabled={abortingAll || pending === 0}
              variant="ghost" className="!text-rose-500"
            >
              {abortingAll ? t('home.aborting') : t('home.abortAll')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
