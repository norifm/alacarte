import express from 'express'

import {
  followArtist,
  getFollowedArtist,
  listFollowedArtists,
  listNewestReleases,
  unfollowArtist,
  readFollowingStore,
  recomputeFollowedArtist,
} from '../lib/followedArtistsStore.mjs'
import { runAutoDownloadCheck } from '../lib/autoDownloads.mjs'
import { queueAlbums } from '../lib/queue.mjs'
import { scanLibraryOnce, hasAlbumInLibrary } from '../lib/libraryIndex.mjs'
import { loadArtistCatalogCached } from '../lib/artistCatalogCache.mjs'
import { describeInterval, FREQUENCY_VALUES, resolveIntervalMs } from '../lib/checkInterval.mjs'
import { readSettings } from '../lib/settingsStore.mjs'
import { readPlaylistsStore } from '../lib/followedPlaylistsStore.mjs'
import { filterReleasesByScope, normalizeReleaseScope } from '../lib/releaseScope.mjs'

export const followingRouter = express.Router()

followingRouter.get('/', async (_req, res) => {
  try {
    res.json({ artists: await listFollowedArtists() })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

followingRouter.get('/releases', async (_req, res) => {
  try {
    res.json({ albums: await listNewestReleases() })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

followingRouter.post('/check/run', async (_req, res) => {
  try {
    res.json(await runAutoDownloadCheck({ reason: 'manual', force: true }))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

followingRouter.get('/check/effective-interval', async (req, res) => {
  try {
    const settings = await readSettings()
    const store = await readFollowingStore()
    const playlistStore = await readPlaylistsStore()
    const followedCount =
      Object.keys(store.artists || {}).length +
      Object.keys(playlistStore.playlists || {}).length
    const requestedMode = String(req.query?.mode || '')
    const mode = FREQUENCY_VALUES.has(requestedMode)
      ? requestedMode
      : settings.autoDownloadCheckFrequency
    const ms = resolveIntervalMs(mode, followedCount)
    res.json({
      mode,
      followedCount,
      ms: Number.isFinite(ms) ? ms : null,
      label: describeInterval(ms),
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Queues every release of a followed artist that is not in the library
// yet, using the same catalog view (storefront, language, explicit/clean
// preference) as the follow and the auto-download check.
async function queueMissingReleases(artist, { settings, quality, libIndex, followedCount }) {
  const catalog = await loadArtistCatalogCached(
    {
      artistId: artist.id,
      storefront: artist.storefront || settings.storefront || 'us',
      language: settings.language || 'en-US',
      explicitFilter: settings.explicitFilter || 'explicit',
    },
    { followedCount },
  )
  if (!catalog?.albums) return 0
  const missing = []
  for (const album of filterReleasesByScope(catalog.albums, artist.releaseScope)) {
    if (!album.artistName || !album.name) continue
    if (await hasAlbumInLibrary(album.artistName, album.name, libIndex)) continue
    missing.push(album)
  }
  const jobs = await queueAlbums(missing, { storefront: artist.storefront, artistId: artist.id, quality })
  return jobs.length
}

followingRouter.post('/download-missing', async (req, res) => {
  try {
    const settings = await readSettings()
    const store = await readFollowingStore()
    const libIndex = await scanLibraryOnce()
    const followedCount = Object.keys(store.artists || {}).length
    let queuedCount = 0
    for (const artist of Object.values(store.artists)) {
      if (!artist.missingReleaseCount) continue
      queuedCount += await queueMissingReleases(artist, {
        settings,
        quality: req.body?.quality,
        libIndex,
        followedCount,
      })
    }
    res.json({ ok: true, queued: queuedCount })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

followingRouter.post('/:id/download-missing', async (req, res) => {
  try {
    const id = String(req.params.id || '').trim()
    if (!id) return res.status(400).json({ error: 'id required' })
    const store = await readFollowingStore()
    const artist = store.artists[id]
    if (!artist) return res.status(404).json({ error: 'artist not found' })

    let queuedCount = 0
    if (artist.missingReleaseCount > 0) {
      queuedCount = await queueMissingReleases(artist, {
        settings: await readSettings(),
        quality: req.body?.quality,
        libIndex: await scanLibraryOnce(),
        followedCount: Object.keys(store.artists).length,
      })
    }
    res.json({ ok: true, queued: queuedCount })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

followingRouter.get('/:id', async (req, res) => {
  try {
    const artist = await getFollowedArtist(String(req.params.id || '').trim())
    res.json({ artist })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

followingRouter.patch('/:id', async (req, res) => {
  try {
    const id = String(req.params.id || '').trim()
    if (!id) return res.status(400).json({ error: 'id required' })
    const artist = await recomputeFollowedArtist(id, {
      releaseScope: normalizeReleaseScope(req.body?.releaseScope),
    })
    if (!artist) return res.status(404).json({ error: 'artist not found' })
    res.json({ artist })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

followingRouter.post('/:id', async (req, res) => {
  try {
    const id = String(req.params.id || '').trim()
    if (!id) return res.status(400).json({ error: 'id required' })
    const downloadNow = Boolean(req.body?.downloadNow)
    const quality = req.body?.quality
    const releaseScope = normalizeReleaseScope(req.body?.releaseScope)
    const result = await followArtist({ artistId: id, downloadNow, releaseScope })
    const missing = []
    if (downloadNow) {
      const libIndex = await scanLibraryOnce()
      for (const album of result.albums) {
        const owned =
          album.artistName &&
          album.name &&
          (await hasAlbumInLibrary(album.artistName, album.name, libIndex))
        if (!owned) missing.push(album)
      }
    }
    const jobs = await queueAlbums(missing, { artistId: id, quality })
    res.json({ artist: result.artist, queued: jobs.length })
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message })
  }
})

followingRouter.delete('/:id', async (req, res) => {
  try {
    const id = String(req.params.id || '').trim()
    if (!id) return res.status(400).json({ error: 'id required' })
    res.json(await unfollowArtist(id))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})
