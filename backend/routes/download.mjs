import express from 'express'

import {
  enqueueAlbum,
  enqueuePlaylist,
  enqueueSong,
  cancelJob,
  cancelAllJobs,
  getJob,
} from '../lib/queue.mjs'
import { clearBackfill } from '../lib/playlistBackfill.mjs'

export const downloadRouter = express.Router()

downloadRouter.post('/', async (req, res) => {
  try {
    const { albumId, storefront, quality } = req.body || {}
    if (!albumId) return res.status(400).json({ error: 'albumId required' })
    const job = await enqueueAlbum({ albumId, storefront, quality })
    res.status(202).json({ job })
  } catch (err) {
    if (err?.statusCode === 409 || err?.code === 'ALREADY_IN_LIBRARY') {
      return res.status(409).json({ error: err.message || 'Already in library' })
    }
    res.status(500).json({ error: err.message })
  }
})

downloadRouter.post('/bulk', async (req, res) => {
  const rawIds = Array.isArray(req.body?.albumIds) ? req.body.albumIds : []
  const albumIds = [...new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))]
  if (albumIds.length === 0) return res.status(400).json({ error: 'albumIds required' })
  const { storefront, quality } = req.body || {}

  let queued = 0
  let skippedExisting = 0
  const errors = []
  for (const albumId of albumIds) {
    try {
      const job = await enqueueAlbum({ albumId, storefront, quality })
      if (job) queued += 1
    } catch (err) {
      // cloud-library download-all behavior: an album that is already in the
      // library is skipped, everything after it still queues.
      if (err?.code === 'ALREADY_IN_LIBRARY') {
        skippedExisting += 1
        continue
      }
      errors.push({ albumId, code: err?.code || null, error: err?.message || 'Failed' })
    }
  }
  res.json({ requested: albumIds.length, queued, skippedExisting, errors })
})

downloadRouter.post('/song', async (req, res) => {
  try {
    const { songId, albumId, storefront, quality } = req.body || {}
    if (!songId) return res.status(400).json({ error: 'songId required' })
    const job = await enqueueSong({ songId, albumId: albumId || null, storefront, quality })
    res.status(202).json({ job })
  } catch (err) {
    if (err?.statusCode === 409 || err?.code === 'ALREADY_IN_LIBRARY') {
      return res.status(409).json({ error: err.message || 'Already in library' })
    }
    res.status(500).json({ error: err.message })
  }
})

downloadRouter.post('/playlist', async (req, res) => {
  try {
    const { playlistId, libraryId, storefront, quality } = req.body || {}
    if (!playlistId && !libraryId) {
      return res.status(400).json({ error: 'playlistId or libraryId required' })
    }
    const job = await enqueuePlaylist({ playlistId, libraryId, storefront, quality })
    res.status(202).json({ job })
  } catch (err) {
    if (err?.statusCode === 409 || err?.code === 'ALREADY_IN_LIBRARY') {
      return res.status(409).json({ error: err.message || 'Already in library' })
    }
    if (err?.statusCode === 412 || err?.code === 'NO_MEDIA_USER_TOKEN') {
      return res.status(412).json({ error: err.message })
    }
    res.status(500).json({ error: err.message })
  }
})

downloadRouter.post('/cancel-all', async (_req, res) => {
  try {
    // First, so the cancelled jobs are not replaced by waiting playlist tracks.
    const waiting = await clearBackfill()
    const r = await cancelAllJobs()
    res.json({ ...r, cancelled: r.cancelled + waiting })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

downloadRouter.get('/:id', (req, res) => {
  const j = getJob(req.params.id)
  if (!j) return res.status(404).json({ error: 'job not found' })
  res.json({ job: j })
})

downloadRouter.delete('/:id', async (req, res) => {
  try {
    const r = await cancelJob(req.params.id)
    res.json(r)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})
