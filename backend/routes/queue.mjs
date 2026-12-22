import express from 'express'

import {
  listPublicJobs,
  listHistory,
  getQueueState,
  setQueuePaused,
  retryFailedAndResume,
  reorderQueue,
} from '../lib/queue.mjs'
import { backfillState } from '../lib/playlistBackfill.mjs'

export const queueRouter = express.Router()

queueRouter.get('/', (_req, res) => {
  res.json({ jobs: listPublicJobs(), ...getQueueState(), backfill: backfillState() })
})

queueRouter.get('/history', (req, res) => {
  res.json({ jobs: listHistory(req.query?.limit) })
})

queueRouter.put('/order', (req, res) => {
  if (!Array.isArray(req.body?.ids)) return res.status(400).json({ error: 'ids must be an array' })
  res.json({ order: reorderQueue(req.body.ids) })
})

queueRouter.post('/pause', (_req, res) => {
  res.json(setQueuePaused(true))
})

queueRouter.post('/resume', (_req, res) => {
  res.json(setQueuePaused(false))
})

queueRouter.post('/retry-failed', (_req, res) => {
  res.json(retryFailedAndResume())
})
