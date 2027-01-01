import type { Job } from '../api/client'

/** Downloads of the same album or playlist, in the order they came in. */
export type JobGroup = { key: string; jobs: Job[] }

const keyOf = (job: Job) =>
  job.kind === 'playlist' ? `playlist:${job.playlistId || job.libraryPlaylistId || job.id}` : `album:${job.albumId || job.id}`

export function groupJobs(jobs: Job[]): JobGroup[] {
  const groups = new Map<string, Job[]>()
  for (const job of jobs) {
    const key = keyOf(job)
    const group = groups.get(key)
    if (group) group.push(job)
    else groups.set(key, [job])
  }
  return [...groups].map(([key, group]) => ({ key, jobs: group }))
}

/** What an entry is called: the album once there are several of its tracks, else what was asked for. */
export const groupName = ({ jobs }: JobGroup) => (jobs.length > 1 && jobs[0].albumName) || jobs[0].albumTitle

export const isCancelled = (job: Job) => Boolean(job.cancelled || job.error === 'Cancelled')

/** What did not work out, or left tracks missing. */
export const wentWrong = (job: Job) =>
  (job.status === 'failed' && !isCancelled(job) && !job.unavailable) || Boolean(job.partial)

/** Whether asking again can help. octo-fiesta asks again itself, and an upgrade is offered again in Downloads. */
export const canRetry = (job: Job) => wentWrong(job) && !job.forOcto && job.kind !== 'upgrade'

const RECENT_MS = 3 * 24 * 60 * 60 * 1000

/** The groups of the last days that still need another try: nothing of them is under way or went well since. */
export function unresolved(jobs: Job[], now = Date.now()): JobGroup[] {
  return groupJobs(jobs)
    .map(({ key, jobs: group }) => {
      const latest = new Map<string, Job>()
      for (const job of group) {
        const what = `${job.kind}:${job.songId || ''}`
        const before = latest.get(what)
        if (!before || job.createdAt > before.createdAt) latest.set(what, job)
      }
      return { key, jobs: [...latest.values()].filter((job) => canRetry(job) && now - job.updatedAt < RECENT_MS) }
    })
    .filter((group) => group.jobs.length > 0)
}
