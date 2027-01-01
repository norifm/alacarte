import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, Pause } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { api, type Album } from '../api/client'
import { useEventStream } from '../hooks/useEventStream'
import { useHealth } from '../hooks/useHealth'
import { useLibraryPresence } from '../hooks/useLibraryPresence'
import { useQueue } from '../hooks/useQueue'
import { useRetry } from '../hooks/useRetry'
import { groupJobs, groupName, unresolved } from '../lib/jobs'
import { getViewCache, setViewCache } from '../lib/viewCache'
import { AlbumCard } from '../components/AlbumCard'
import { Button } from '../components/Button'
import { Empty } from '../components/Empty'
import { HealthGlyph } from '../components/HealthPill'
import { JobCard } from '../components/JobCard'
import { LibraryCard } from '../components/LibraryCard'
import { Messages } from '../components/Messages'
import { PageAction } from '../components/PageAction'
import { PageTitle } from '../components/PageTitle'
import { QueuePausedNotice } from '../components/QueuePausedNotice'
import { Shelf } from '../components/Shelf'
import { Sketch } from '../components/Sketch'

const QUEUE_SHOWN = 15
const ADDED_SHOWN = 24

// What followed artists put out lately, at once as last seen and then as it is now.
function useNewReleases() {
  const [albums, setAlbums] = useState<Album[]>(() => getViewCache<Album[]>('home:releases') ?? [])
  const load = () =>
    api
      .followedReleases()
      .then((r) => {
        setViewCache('home:releases', r.albums)
        setAlbums(r.albums)
      })
      .catch(() => {})
  useEffect(() => {
    void load()
  }, [])
  useEventStream((type, data) => {
    if (type === 'following.releases' || (type === 'following.updated' && data?.followed !== undefined)) void load()
  })
  return albums
}

export function HomePage() {
  const { t, i18n } = useTranslation()
  const { jobs, active, loading, backfill, paused } = useQueue()
  const { albums, singles, ready, error: libraryError, refreshLibraryPresence } = useLibraryPresence()
  const { health, loading: checking } = useHealth()
  const releases = useNewReleases()
  const { retry, busy, error, dismiss } = useRetry()

  // Files added by hand are not announced. When nothing changed this is a 304.
  useEffect(() => {
    if (ready) void refreshLibraryPresence(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const queue = useMemo(() => groupJobs(active), [active])
  const shown = queue.slice(0, queue.length > QUEUE_SHOWN ? QUEUE_SHOWN - 1 : QUEUE_SHOWN)
  const more = active.length - shown.reduce((n, group) => n + group.jobs.length, 0) + backfill.waiting
  const added = useMemo(
    () => [...albums, ...singles].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)).slice(0, ADDED_SHOWN),
    [albums, singles],
  )
  const wrong = useMemo(() => unresolved(jobs), [jobs])

  const day = (date: string) => {
    const at = new Date(`${date}T12:00:00`)
    if (Number.isNaN(at.getTime())) return date
    // In January last December still needs no year.
    const lately = Date.now() - at.getTime() < 300 * 24 * 60 * 60 * 1000
    return at.toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', year: lately ? undefined : 'numeric' })
  }

  const waiting = loading || (!ready && !libraryError)
  const nothing = !active.length && !backfill.waiting && !added.length && !releases.length && !wrong.length && !paused
  return (
    <div className="list-page">
      <Messages of={[error && { key: 'error', text: error, onDismiss: dismiss, bad: true }]} />
      {/* On a phone the status is here; the dock only speaks up when something is wrong. */}
      <PageTitle aside={<HealthGlyph health={health} loading={checking} className="h-12 w-12 md:hidden" />}>
        {t('nav.home')}
      </PageTitle>

      {waiting ? (
        <Sketch kind="grid" />
      ) : nothing ? (
        <Empty icon={Download} title={t('home.noActiveDownloads')} body={t('home.noRecentDownloads')}>
          <Link to="/search" className="pill small quiet">
            {t('nav.search')}
          </Link>
        </Empty>
      ) : (
        <>
          <QueuePausedNotice />
          {(queue.length > 0 || backfill.waiting > 0) && (
            <Shelf
              title={active.some((job) => job.status === 'running') ? t('home.downloading') : t('queue.title')}
              to="/queue"
              tools={
                // Once paused, the notice above has the way to go on.
                !paused && (
                  <PageAction icon={Pause} label={t('queue.pause')} onClick={() => void api.pauseQueue().catch(() => {})} />
                )
              }
            >
              {shown.map((group) => (
                <JobCard key={group.key} group={group} />
              ))}
              {more > 0 && (
                <Link to="/queue" className="group flex min-w-0 flex-col">
                  <span className="card-cover plate text-[22px] font-semibold !text-quiet">+{more}</span>
                  <span className="truncate pt-2 text-sm font-medium leading-[19px] md:leading-[18px]">{t('home.showQueue')}</span>
                </Link>
              )}
            </Shelf>
          )}
          {added.length > 0 && (
            <Shelf title={t('home.justAdded')} to="/library">
              {added.map((item) => (
                <LibraryCard key={item.id} item={item} />
              ))}
            </Shelf>
          )}
          {releases.length > 0 && (
            <Shelf title={t('home.newReleases')} to="/following">
              {releases.map((album) => (
                <AlbumCard key={album.id} album={album} when={album.releaseDate ? day(album.releaseDate) : undefined} />
              ))}
            </Shelf>
          )}
          {wrong.length > 0 && (
            <section>
              <div className="grouped">
                <div className="group-row">
                  <Link to="/queue" className="words">
                    <span>{t('home.problems', { count: wrong.length })}</span>
                    <span className="sub truncate">{wrong.map(groupName).join(', ')}</span>
                  </Link>
                  <Button disabled={busy} className="small" onClick={() => void retry(wrong.flatMap((group) => group.jobs))}>
                    {t('home.tryAgain')}
                  </Button>
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}
