import { memo } from 'react'
import { MusicNote, Playlist, Xmark } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { api } from '../api/client'
import { formatPercent, stripYear } from '../lib/format'
import { groupName, type JobGroup } from '../lib/jobs'
import { CoverCard } from './CoverCard'

type Props = { group: JobGroup }

/** An album or playlist in the queue: its cover dimmed while it waits, with a ring that fills while it is
    downloaded. */
export const JobCard = memo(
  function JobCard({ group }: Props) {
    const { t } = useTranslation()
    const { jobs } = group
    const name = groupName(group)
    const job = jobs.find((j) => j.status === 'running') ?? jobs[0]
    const running = job.status === 'running'
    const playlist = job.kind === 'playlist'
    const to = !playlist
      ? `/album/${job.albumId}`
      : job.playlistId
        ? `/playlist/${job.playlistId}`
        : `/playlist/library/${job.libraryPlaylistId}`
    const songs = job.kind === 'song' ? t('library.tracks', { count: jobs.length }) : null
    return (
      <CoverCard
        to={to}
        src={job.artworkUrl}
        fallback={playlist ? <Playlist className="h-[34%] w-[34%]" /> : <MusicNote className="h-[34%] w-[34%]" />}
        over={
          <span className="card-wait">
            {running && (
              <svg
                viewBox="0 0 48 48"
                role="progressbar"
                aria-label={name}
                aria-valuenow={Math.round(job.progress)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <circle cx="24" cy="24" r="21" />
                <circle cx="24" cy="24" r="21" pathLength={100} strokeDasharray={`${Math.min(100, Math.max(0, job.progress))} 100`} />
              </svg>
            )}
          </span>
        }
        name={stripYear(name)}
        line={[running && formatPercent(job.progress), songs, job.artist].filter(Boolean).join(' · ')}
        action={
          <button
            type="button"
            onClick={() => jobs.forEach((j) => void api.cancel(j.id).catch(() => {}))}
            aria-label={t('queueItem.cancelNamed', { name })}
            data-hint={t('queueItem.cancel')}
            className="glyph chrome card-action h-[34px] w-[34px]"
          >
            <Xmark className="h-[18px] w-[18px]" />
          </button>
        }
      />
    )
  },
  (a, b) => a.group.jobs.length === b.group.jobs.length && a.group.jobs.every((job, i) => job === b.group.jobs[i]),
)
