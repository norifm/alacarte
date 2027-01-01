import { test } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fsp from 'node:fs/promises'
import crypto from 'node:crypto'

const tmpConfig = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-follow-check-'))
process.env.AMDL_CONFIG_DIR = tmpConfig
process.env.AMDL_MUSIC_PATH = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-follow-check-music-'))
process.env.AMDL_SECRET_KEY = crypto.randomBytes(32).toString('hex')

const FOLLOWED_AT = Date.parse('2026-06-15T12:00:00Z')

const release = (id, releaseDate, name = `Release ${id}`) => ({
  id,
  type: 'albums',
  attributes: { name, artistName: 'Band', releaseDate, trackCount: 1 },
})

// Fake Apple: `listed` is the popularity ordered list, `views` the newest first ones.
const realFetch = globalThis.fetch
let listed = []
let views = {}
globalThis.fetch = async (url) => {
  const u = String(url)
  if (u === 'https://music.apple.com') return new Response('<script src="/assets/index~abc.js"></script>')
  if (u.includes('/assets/index~')) return new Response('x="eyJa.eyJb.sig"')
  if (u.includes('/artists/')) {
    const asked = (new URL(u).searchParams.get('views') || '').split(',')
    return Response.json({
      data: [
        {
          id: 'art1',
          type: 'artists',
          attributes: { name: 'Band' },
          relationships: { albums: { data: listed } },
          views: Object.fromEntries(
            Object.entries(views).filter(([name]) => asked.includes(name)).map(([name, data]) => [name, { data }]),
          ),
        },
      ],
    })
  }
  const id = u.match(/\/albums\/([^/?]+)/)?.[1]
  const album = [...listed, ...Object.values(views).flat()].find((a) => a.id === id)
  return Response.json({ data: [{ ...album, relationships: { tracks: { data: [] } } }] })
}

const { ensureConfigDir, writeSettings } = await import('../lib/settingsStore.mjs')
const { loadSecretsAtBoot } = await import('../lib/secretKey.mjs')
await ensureConfigDir(tmpConfig)
loadSecretsAtBoot(tmpConfig)
await writeSettings({ autoDownloadsEnabled: true })

const { invalidateArtistCatalog } = await import('../lib/artistCatalogCache.mjs')
const { listFollowedArtists, listNewestReleases, readFollowingStore, updateFollowedArtist } = await import(
  '../lib/followedArtistsStore.mjs'
)
const { onEvent } = await import('../lib/eventBus.mjs')
const { runAutoDownloadCheck } = await import('../lib/autoDownloads.mjs')
const { setQueuePaused, cancelAllJobs, __test__ } = await import('../lib/queue.mjs')
setQueuePaused(true)
// The gateway's pacing timers do not keep the process alive on their own.
const keepAlive = setInterval(() => {}, 1000)
test.after(() => {
  clearInterval(keepAlive)
  globalThis.fetch = realFetch
})

async function check({ list, newest = {}, known = [] }) {
  await cancelAllJobs()
  invalidateArtistCatalog()
  listed = list
  views = newest
  await fsp.writeFile(
    path.join(tmpConfig, 'followed-artists.json'),
    JSON.stringify({
      version: 1,
      artists: { art1: { id: 'art1', name: 'Band', storefront: 'us', followedAt: FOLLOWED_AT, knownReleaseIds: known } },
    }),
  )
  const result = await runAutoDownloadCheck({ force: true })
  return {
    result,
    artist: (await readFollowingStore()).artists.art1,
    queued: [...__test__.state.jobs.values()].filter((j) => j.status === 'queued').map((j) => j.albumId).sort(),
  }
}

test('an old release with an unknown id is not downloaded, but still counts as missing', async () => {
  const { result, artist, queued } = await check({
    list: [release('known', '2020-01-01'), release('old', '2019-03-01'), release('new', '2026-07-01')],
    known: ['known'],
  })
  assert.deepEqual(queued, ['new'])
  assert.equal(result.discovered, 1)
  assert.deepEqual([...artist.knownReleaseIds].sort(), ['known', 'new', 'old'])
  assert.equal(artist.missingReleaseCount, 3)
})

test('releases from around the day of the follow are downloaded', async () => {
  const { queued } = await check({
    list: [release('sameday', '2026-06-15'), release('dayBefore', '2026-06-14'), release('weekBefore', '2026-06-08')],
  })
  assert.deepEqual(queued, ['dayBefore', 'sameday'])
})

test('a release without a date is still downloaded', async () => {
  const { queued } = await check({ list: [release('undated', undefined)] })
  assert.deepEqual(queued, ['undated'])
})

test('a new release missing from the popularity list is found in the newest views', async () => {
  const { artist, queued } = await check({
    list: [release('known', '2020-01-01')],
    newest: {
      singles: [release('single', '2026-08-01'), release('oldSingle', '2018-01-01')],
      'full-albums': [release('album', '2026-07-01'), release('known', '2020-01-01')],
    },
    known: ['known'],
  })
  assert.deepEqual(queued, ['album', 'single'])
  assert.equal(artist.totalReleaseCount, 4)
})

test('the latest releases are kept by a check and read again when they are old', async () => {
  const names = async () => (await listNewestReleases()).map((album) => album.id)
  await check({ list: [release('b', '2026-07-01'), release('soon', '2999-01-01'), release('c', '2026-08-01'), release('a', '2025-01-01')] })
  assert.deepEqual(await names(), ['c', 'b', 'a'])
  assert.equal('newest' in (await listFollowedArtists())[0], false)

  // A day later another look finds the new one, without keeping the page waiting.
  await updateFollowedArtist('art1', { newestAt: Date.now() - 25 * 60 * 60 * 1000 })
  invalidateArtistCatalog()
  listed = [release('d', '2026-09-01'), ...listed]
  const announced = new Promise((resolve) => {
    const off = onEvent((evt) => {
      if (evt.type !== 'following.releases') return
      off()
      resolve()
    })
  })
  assert.deepEqual(await names(), ['c', 'b', 'a'])
  await announced
  assert.deepEqual(await names(), ['d', 'c', 'b', 'a'])
})
