import express from 'express'

import { sendAppleError } from '../lib/appleErrors.mjs'
import { normalizePlaylist } from '../lib/appleApi.mjs'
import { getPlaylistCached } from '../lib/catalogCache.mjs'
import { getLibraryPlaylistCached } from '../lib/libraryPlaylistCache.mjs'
import { readAppleCreds, readSettings } from '../lib/settingsStore.mjs'

export const playlistRouter = express.Router()

playlistRouter.get('/library/:libraryId', async (req, res) => {
  try {
    const libraryId = String(req.params.libraryId || '').trim()
    if (!libraryId) return res.status(400).json({ error: 'libraryId required' })
    const settings = await readSettings()
    const creds = await readAppleCreds()
    if (!creds.mediaUserToken) {
      return res.status(412).json({ error: 'media-user-token not configured' })
    }
    const playlist = await getLibraryPlaylistCached({
      libraryId,
      mediaUserToken: creds.mediaUserToken,
      storefront: settings.storefront,
      language: settings.language || 'en-US',
    })
    if (!playlist) return res.status(404).json({ error: 'playlist not found' })
    res.json({ playlist, storefront: settings.storefront || 'us' })
  } catch (err) {
    if (err.code === 'NO_MEDIA_USER_TOKEN' || err.code === 'MEDIA_USER_TOKEN_REJECTED') {
      // Not Apple's own 401, which the page would take for the end of its session here.
      return res.status(412).json({ error: err.message })
    }
    sendAppleError(res, err)
  }
})

playlistRouter.get('/:id', async (req, res) => {
  try {
    const id = String(req.params.id || '').trim()
    if (!id) return res.status(400).json({ error: 'id required' })
    const settings = await readSettings()
    const storefront = String(
      req.query.storefront || settings.storefront || 'us',
    )
    const language = settings.language || 'en-US'
    const raw = await getPlaylistCached({ storefront, id, language })
    const playlist = normalizePlaylist(raw?.data?.[0])
    if (!playlist) return res.status(404).json({ error: 'playlist not found' })
    res.json({ playlist, storefront })
  } catch (err) {
    sendAppleError(res, err)
  }
})
