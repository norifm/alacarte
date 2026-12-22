import express from 'express'

import { sendAppleError } from '../lib/appleErrors.mjs'
import { normalizeAlbum } from '../lib/appleApi.mjs'
import { getAlbumCached } from '../lib/catalogCache.mjs'
import { readSettings } from '../lib/settingsStore.mjs'

export const albumRouter = express.Router()

albumRouter.get('/:id', async (req, res) => {
  try {
    const id = String(req.params.id || '').trim()
    if (!id) return res.status(400).json({ error: 'id required' })
    const settings = await readSettings()
    const storefront = String(
      req.query.storefront || settings.storefront || 'us',
    )
    const language = settings.language || 'en-US'
    const raw = await getAlbumCached({ storefront, id, language })
    const album = normalizeAlbum(raw?.data?.[0])
    if (!album) return res.status(404).json({ error: 'album not found' })
    res.json({ album, storefront })
  } catch (err) {
    sendAppleError(res, err)
  }
})
