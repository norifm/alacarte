import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import fsp from 'node:fs/promises'
import crypto from 'node:crypto'

const tmpConfig = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-discography-'))
process.env.AMDL_CONFIG_DIR = tmpConfig
process.env.AMDL_MUSIC_PATH = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-discography-music-'))
process.env.AMDL_SECRET_KEY = crypto.randomBytes(32).toString('hex')
process.env.APPLE_GATEWAY_INTERVAL_MS = '0'
process.env.APPLE_GATEWAY_MIN_INTERVAL_MS = '0'

const FOLLOWED_AT = Date.parse('2026-06-15T12:00:00Z')

const release = (id, attributes = {}) => ({
  id: String(id),
  type: 'albums',
  attributes: { name: `Release ${id}`, artistName: 'Band', releaseDate: '2001-01-01', trackCount: 1, ...attributes },
})
const ids = (from, to) => Array.from({ length: to - from }, (_, i) => String(from + i))

// Fake Apple: `discography` is the whole popularity list, `views` the newest first ones.
const realFetch = globalThis.fetch
let discography = []
let views = {}
let calls = []
let failFrom = Infinity
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url))
  if (u.hostname === '127.0.0.1') return realFetch(url, init)
  if (u.href === 'https://music.apple.com/') return new Response('<script src="/assets/index~abc.js"></script>')
  if (u.pathname.includes('/assets/index~')) return new Response('x="eyJa.eyJb.sig"')
  if (/\/artists\/[^/]+\/albums$/.test(u.pathname)) {
    const offset = Number(u.searchParams.get('offset'))
    const limit = Number(u.searchParams.get('limit'))
    calls.push(`albums ${offset}`)
    if (offset >= failFrom) return new Response('oops', { status: 500 })
    const data = discography.slice(offset, offset + limit)
    if (!data.length) return new Response('{"errors":[{"title":"No related resources"}]}', { status: 404 })
    return Response.json({ data })
  }
  if (u.pathname.includes('/artists/')) {
    calls.push('artist')
    const next = discography.length > 50 ? { next: '/v1/catalog/us/artists/art1/albums?offset=50' } : {}
    return Response.json({
      data: [
        {
          id: 'art1',
          type: 'artists',
          attributes: { name: 'Band' },
          relationships: { albums: { data: discography.slice(0, 50), ...next } },
          views: Object.fromEntries(Object.entries(views).map(([name, data]) => [name, { data }])),
        },
      ],
    })
  }
  const id = u.pathname.match(/\/albums\/([^/]+)/)?.[1]
  return Response.json({ data: [{ ...release(id), relationships: { tracks: { data: [] } } }] })
}

const { ensureConfigDir, writeSettings } = await import('../lib/settingsStore.mjs')
const { loadSecretsAtBoot } = await import('../lib/secretKey.mjs')
await ensureConfigDir(tmpConfig)
loadSecretsAtBoot(tmpConfig)
await writeSettings({ autoDownloadsEnabled: true })

const { invalidateArtistCatalog, loadArtistCatalogCached, loadWholeArtistCatalogCached, peekAnyCachedCatalog, peekArtistCatalog } =
  await import('../lib/artistCatalogCache.mjs')
const { followArtist, readFollowingStore } = await import('../lib/followedArtistsStore.mjs')
const { runAutoDownloadCheck } = await import('../lib/autoDownloads.mjs')
const { setQueuePaused, cancelAllJobs, __test__ } = await import('../lib/queue.mjs')
const { artistRouter } = await import('../routes/artist.mjs')
setQueuePaused(true)
const keepAlive = setInterval(() => {}, 1000)

const app = express()
app.use('/artist', artistRouter)
const server = http.createServer(app)
await new Promise((r) => server.listen(0, '127.0.0.1', r))

const realNow = Date.now
test.after(async () => {
  clearInterval(keepAlive)
  Date.now = realNow
  globalThis.fetch = realFetch
  server.closeAllConnections()
  await new Promise((r) => server.close(r))
})

const visit = async () => (await realFetch(`http://127.0.0.1:${server.address().port}/artist/art1`)).json()
const listed = (catalog) => catalog.albums.map((album) => album.id)
const opts = { artistId: 'art1', storefront: 'us', language: 'en-US', explicitFilter: 'explicit' }

function apple({ list, newest = {}, failing = Infinity }) {
  invalidateArtistCatalog()
  discography = list
  views = newest
  failFrom = failing
  calls = []
}

test('the artist page lists the whole discography, most popular first and each release once', async () => {
  apple({
    list: ids(0, 230).map((id) => release(id, id === '200' ? { isCompilation: true } : {})),
    newest: { singles: [release('fresh'), release(3), release(120)] },
  })
  const page = await visit()
  assert.deepEqual(listed(page), [...ids(0, 230), 'fresh'])
  assert.deepEqual(calls, ['artist', 'albums 50', 'albums 150'])
  assert.equal(page.albums[200].isCompilation, true)
  assert.ok(page.albums.every((album) => album.artistId === 'art1'))
  assert.equal(page.partial, undefined)

  await visit()
  assert.equal(calls.length, 3, 'a second visit is served from the cache')
})

test('an artist with one page of releases costs one request, as before', async () => {
  apple({ list: ids(0, 46).map((id) => release(id)) })
  assert.equal((await visit()).albums.length, 46)
  assert.deepEqual(calls, ['artist'])
})

test('a full last page does not make the list partial', async () => {
  apple({ list: ids(0, 150).map((id) => release(id)) })
  const page = await visit()
  assert.equal(page.albums.length, 150)
  assert.equal(page.partial, undefined)
  await visit()
  assert.deepEqual(calls, ['artist', 'albums 50', 'albums 150'])
})

test('visits at the same time share the requests', async () => {
  apple({ list: ids(0, 120).map((id) => release(id)) })
  await Promise.all([visit(), visit(), visit()])
  assert.deepEqual(calls, ['artist', 'albums 50'])
})

test('pages read before a failure still show, and the rest is asked for on the next visit', async () => {
  apple({ list: ids(0, 230).map((id) => release(id)), failing: 150 })
  const broken = await visit()
  assert.deepEqual(listed(broken), ids(0, 150))
  assert.equal(broken.partial, true)
  failFrom = Infinity
  const page = await visit()
  assert.deepEqual(listed(page), ids(0, 230))
  assert.equal(page.partial, undefined)
  assert.deepEqual(calls, ['artist', 'albums 50', 'albums 150', 'albums 50', 'albums 150'])
})

test('an enormous discography stops at the cap and says so', async () => {
  apple({ list: ids(0, 3000).map((id) => release(id)) })
  const page = await visit()
  assert.equal(page.albums.length, 650)
  assert.equal(page.partial, true)
  assert.equal(calls.length, 7)
  await visit()
  assert.equal(calls.length, 7)
})

test('the rating preference counts across pages', async () => {
  apple({
    list: [
      release(0, { name: 'Same', contentRating: 'clean' }),
      ...ids(1, 60).map((id) => release(id)),
      release(60, { name: 'Same', contentRating: 'explicit' }),
    ],
  })
  assert.deepEqual(listed(await visit()), ids(1, 61))
})

test('a list read a while ago is read again from the start', async () => {
  apple({ list: ids(0, 120).map((id) => release(id)) })
  await loadArtistCatalogCached(opts)
  // 99 became popular since; going on from 50 would lose the release it pushed down
  discography = [release(99), ...discography.filter((album) => album.id !== '99')]
  Date.now = () => realNow() + 20 * 60 * 1000
  try {
    const catalog = await loadWholeArtistCatalogCached(opts)
    assert.deepEqual(calls.slice(-2), ['albums 0', 'albums 100'])
    assert.deepEqual(listed(catalog).sort(), ids(0, 120).sort())
  } finally {
    Date.now = realNow
  }
})

test('the short list others read stays short after an artist page visit', async () => {
  apple({ list: ids(0, 230).map((id) => release(id)), newest: { singles: [release('fresh')] } })
  const before = await loadArtistCatalogCached(opts)
  assert.deepEqual(calls, ['artist'])
  await visit()
  const expected = [...ids(0, 50), 'fresh']
  assert.deepEqual(listed(before), expected)
  assert.equal(await loadArtistCatalogCached(opts), before)
  assert.equal(peekArtistCatalog(opts), before)
  assert.equal(peekAnyCachedCatalog('art1'), before)
})

test('an artist page visit fills the short list too, so the missing counts keep working', async () => {
  apple({ list: ids(0, 120).map((id) => release(id)) })
  await visit()
  assert.deepEqual(listed(peekAnyCachedCatalog('art1')), ids(0, 50))
})

// Undated releases past the first 50 are what would be queued if the whole list leaked.
for (const visited of [false, true]) {
  test(`following and the auto-download check ${visited ? 'after' : 'without'} an artist page visit`, async () => {
    await cancelAllJobs()
    await fsp.rm(path.join(tmpConfig, 'followed-artists.json'), { force: true })
    const list = ids(0, 230).map((id) => release(id, Number(id) < 50 ? {} : { releaseDate: undefined }))
    apple({ list })
    if (visited) await visit()
    calls = []
    await followArtist({ artistId: 'art1' })
    assert.deepEqual(calls, ['artist'])
    if (visited) await visit()
    calls = []

    const store = await readFollowingStore()
    store.artists.art1.followedAt = FOLLOWED_AT
    assert.equal(store.artists.art1.totalReleaseCount, 50)
    await fsp.writeFile(path.join(tmpConfig, 'followed-artists.json'), JSON.stringify(store))

    const unchanged = await runAutoDownloadCheck({ force: true })
    assert.equal(unchanged.discovered, 0)
    assert.deepEqual(calls, [], 'the check uses the cached short list')

    invalidateArtistCatalog()
    views = { singles: [release('new', { releaseDate: '2026-07-01' })] }
    if (visited) await visit()
    calls = []
    const result = await runAutoDownloadCheck({ force: true })
    assert.equal(result.discovered, 1)
    assert.ok(!calls.some((call) => call.startsWith('albums')))
    const queued = [...__test__.state.jobs.values()].filter((j) => j.status === 'queued').map((j) => j.albumId)
    assert.deepEqual(queued, ['new'])
    const artist = (await readFollowingStore()).artists.art1
    assert.equal(artist.totalReleaseCount, 51)
    assert.equal(artist.knownReleaseIds.length, 51)
  })
}
