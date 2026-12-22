import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

process.env.APPLE_GATEWAY_INTERVAL_MS = '0'
process.env.APPLE_GATEWAY_MIN_INTERVAL_MS = '0'
const tmpConfig = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-backfill-'))
const tmpMusic = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-backfill-music-'))
process.env.AMDL_CONFIG_DIR = tmpConfig
process.env.AMDL_MUSIC_PATH = tmpMusic
process.env.AMDL_SECRET_KEY = crypto.randomBytes(32).toString('hex')

// Fake Apple: song N sits alone on album aN. `down` stands for an outage.
const realFetch = globalThis.fetch
let down = false
const lookups = []
globalThis.fetch = async (url) => {
  const u = String(url)
  if (u === 'https://music.apple.com') return new Response('<script src="/assets/index~abc.js"></script>')
  if (u.includes('/assets/index~')) return new Response('x="eyJa.eyJb.sig"')
  if (down) throw new TypeError('fetch failed')
  const id = u.match(/\/(?:albums|songs)\/a?([^/?]+)/)[1]
  const song = {
    id, type: 'songs', attributes: { name: `Song ${id}`, artistName: 'Band', isrc: `ISRC${id}`, playParams: { id } },
  }
  if (u.includes('/songs/')) {
    lookups.push(id)
    if (id === 'gone') return new Response('', { status: 404 })
    return Response.json({ data: [{ ...song, relationships: { albums: { data: [{ id: `a${id}` }] } } }] })
  }
  return Response.json({
    data: [{
      id: `a${id}`, type: 'albums',
      attributes: { name: `Album ${id}`, artistName: 'Band', trackCount: 1, url: '' },
      relationships: { tracks: { data: [song] } },
    }],
  })
}

const { ensureConfigDir } = await import('../lib/settingsStore.mjs')
const { loadSecretsAtBoot } = await import('../lib/secretKey.mjs')
await ensureConfigDir(tmpConfig)
loadSecretsAtBoot(tmpConfig)
const { getDb } = await import('../lib/db.mjs')
const { cancelAllJobs, setQueuePaused, __test__ } = await import('../lib/queue.mjs')
const { createFollowedPlaylist, getFollowedPlaylistRecord, unfollowPlaylist } =
  await import('../lib/followedPlaylistsStore.mjs')
const { backfillState, clearBackfill, feedQueue, keepFutureOnly, previewBackfill, startBackfill, startPlaylistBackfill } =
  await import('../lib/playlistBackfill.mjs')
const { state } = __test__

test.after(() => {
  globalThis.fetch = realFetch
})

const follow = (id, tracks, fields = {}) =>
  createFollowedPlaylist({
    id, catalogId: id, name: id, lastCheckedAt: 1, knownTrackIds: [], ...fields,
    trackIndex: tracks.map((t) => {
      const track = typeof t === 'string' ? { id: t } : t
      return { catalogId: track.id, name: `Song ${track.id}`, artistName: 'Band', ...track }
    }),
  })
const songs = (from, count) => Array.from({ length: count }, (_, i) => String(from + i))
const queuedSongs = () => state.queue.map((id) => state.jobs.get(id).songId)

async function reset() {
  state.jobs.clear()
  state.queue = []
  // Takes the only slot, so queued jobs stay queued.
  state.active = new Set(['busy'])
  lookups.length = 0
  down = false
  setQueuePaused(false)
  await clearBackfill()
}

test('the preview counts each missing song once and skips owned and queued ones', async () => {
  await reset()
  fs.mkdirSync(path.join(tmpMusic, 'Band/Album'), { recursive: true })
  fs.writeFileSync(path.join(tmpMusic, 'Band/Album/01. Song owned.flac'), '')
  state.jobs.set('j', { id: 'j', kind: 'song', status: 'queued', songId: '3', isrc: 'ISRC3' })
  await follow('mix', ['1', '2', '3', 'owned', { id: 'local', downloadable: false }])
  await follow('other', ['2', { id: '1b', isrc: 'X1' }, { id: '1c', isrc: 'X1' }])
  await follow('new', [], { lastCheckedAt: 0 })

  assert.deepEqual(await previewBackfill(['mix', 'other', 'new', 'unknown']), {
    tracks: 3, alreadyQueued: 1, notSynced: 1,
  })
  assert.deepEqual(backfillState(), { waiting: 0, playlists: {} }, 'a preview changes nothing')
})

test('tracks move into the queue in batches, in order, as room opens up', async () => {
  await reset()
  await follow('long', songs(1000, 50))
  assert.equal((await startBackfill(['long'], { quality: 'alac' })).tracks, 50)
  await feedQueue()
  assert.deepEqual(queuedSongs(), songs(1000, 30))
  assert.equal(state.jobs.get(state.queue[0]).quality, 'alac')
  assert.deepEqual(backfillState(), { waiting: 20, playlists: { long: 20 } })
  assert.equal((await previewBackfill(['long'])).alreadyQueued, 50)

  for (const id of state.queue.splice(0, 20)) state.jobs.delete(id)
  await feedQueue()
  assert.equal(state.queue.length, 10, 'no refill before the queue runs low')
  state.jobs.delete(state.queue.shift())
  await feedQueue()
  assert.deepEqual(queuedSongs(), songs(1021, 29))
  assert.equal(backfillState().waiting, 0)
  assert.equal(new Set(lookups).size, lookups.length, 'no song is looked up twice')
})

test('a paused queue is not filled up, resuming goes on', async () => {
  await reset()
  startPlaylistBackfill()
  await follow('paused', songs(2000, 3))
  setQueuePaused(true)
  await startBackfill(['paused'])
  await feedQueue()
  assert.equal(state.queue.length, 0)
  setQueuePaused(false)
  await feedQueue()
  assert.equal(state.queue.length, 3)
})

test('a song Apple no longer has is dropped, the others go on', async () => {
  await reset()
  await follow('gone', ['gone', '3000'])
  await startBackfill(['gone'])
  await feedQueue()
  assert.deepEqual(queuedSongs(), ['3000'])
  assert.equal(backfillState().waiting, 0)
})

test('future additions only marks the tracks as seen and lets go of the waiting ones', async () => {
  await reset()
  setQueuePaused(true)
  await follow('a', ['4000', '4001'])
  await follow('b', ['4001'])
  await startBackfill(['a', 'b'])
  assert.deepEqual(await keepFutureOnly(['a', 'unknown']), { playlists: 1 })
  assert.deepEqual((await getFollowedPlaylistRecord('a')).knownTrackIds, ['4000', '4001'])
  assert.deepEqual(backfillState(), { waiting: 1, playlists: { b: 1 } }, 'b still wants the shared song')
  await unfollowPlaylist('b')
  assert.equal(backfillState().waiting, 0)
})

test('aborting everything leaves nothing that could queue again', async () => {
  await reset()
  await follow('abort', songs(5000, 60))
  await startBackfill(['abort'])
  assert.equal(await clearBackfill() > 0, true)
  await cancelAllJobs()
  await feedQueue()
  assert.equal(state.queue.length, 0)
})

test('during an Apple outage the tracks keep waiting', async () => {
  await reset()
  await follow('outage', songs(6000, 3))
  down = true
  await startBackfill(['outage'])
  await feedQueue()
  assert.equal(state.queue.length, 0)
  assert.equal(backfillState().waiting, 3)
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM playlist_backfill').get().n, 3)
})
