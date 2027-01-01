import { memo, useEffect, useState } from 'react'
import { Reorder, useDragControls } from 'framer-motion'
import { Menu as GripVertical } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { api, type Job } from '../api/client'
import { QueueItem } from './QueueItem'

function QueuedRow({ job, onMoveTop, onDragEnd }: {
  job: Job
  onMoveTop?: () => void
  onDragEnd: () => void
}) {
  const { t } = useTranslation()
  const controls = useDragControls()
  return (
    <Reorder.Item value={job.id} dragListener={false} dragControls={controls} onDragEnd={onDragEnd} className="rounded-[10px] bg-[var(--page)] md:rounded-[7px]">
      <QueueItem
        job={job}
        onMoveTop={onMoveTop}
        dragHandle={
          <button
            type="button"
            aria-label={t('queueItem.dragToReorder')}
            onPointerDown={(e) => controls.start(e)}
            data-hint=""
            className="-ml-1 -mr-1 flex h-10 w-6 shrink-0 cursor-grab touch-none items-center justify-center text-quiet hover:text-ink active:cursor-grabbing"
          >
            <GripVertical className="h-4 w-4" />
          </button>
        }
      />
    </Reorder.Item>
  )
}

const serverOrder = (jobs: Job[]) => jobs.map((j) => j.id)

// The downloads waiting their turn, to be dragged or moved to the top. Only drawn again when one of them
// changes, not with every step of the download under way.
export const QueuedJobs = memo(
  function QueuedJobs({ jobs }: { jobs: Job[] }) {
    const byId = new Map(jobs.map((j) => [j.id, j]))
    // Local order while dragging; snaps back to the server order otherwise.
    const [order, setOrder] = useState(() => serverOrder(jobs))
    const current = serverOrder(jobs).join('\n')
    useEffect(() => {
      setOrder(current ? current.split('\n') : [])
    }, [current])

    if (jobs.length < 2) {
      return (
        <div className="rows">
          {jobs.map((j) => (
            <QueueItem key={j.id} job={j} />
          ))}
        </div>
      )
    }

    const commit = (ids: string[]) => {
      setOrder(ids)
      api.reorderQueue(ids).catch(() => setOrder(serverOrder(jobs)))
    }

    return (
      <Reorder.Group axis="y" values={order} onReorder={setOrder} className="rows">
        {order
          .filter((id) => byId.has(id))
          .map((id, i) => (
            <QueuedRow
              key={id}
              job={byId.get(id)!}
              onMoveTop={i === 0 ? undefined : () => commit([id, ...order.filter((x) => x !== id)])}
              onDragEnd={() => commit(order)}
            />
          ))}
      </Reorder.Group>
    )
  },
  (a, b) => a.jobs.length === b.jobs.length && a.jobs.every((j, i) => j === b.jobs[i]),
)
