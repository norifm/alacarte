import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import express from 'express'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import fsp from 'node:fs/promises'

const tmpConfig = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-cloud-'))
process.env.AMDL_CONFIG_DIR = tmpConfig
process.env.AMDL_MUSIC_PATH = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-cloud-music-'))
process.env.AMDL_SECRET_KEY = crypto.randomBytes(32).toString('hex')
process.env.APPLE_GATEWAY_INTERVAL_MS = '0'
process.env.APPLE_GATEWAY_MIN_INTERVAL_MS = '0'

const { encryptSecret, ensureConfigDir, writeSettings } = await import('../lib/settingsStore.mjs')
const { loadSecretsAtBoot } = await import('../lib/secretKey.mjs')
await ensureConfigDir(tmpConfig)
loadSecretsAtBoot(tmpConfig)
const { cloudLibraryRouter } = await import('../routes/cloudLibrary.mjs')

const realFetch = globalThis.fetch
let round = 1
let libraryCalls = []
let refused = []
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url))
  if (u.hostname === '127.0.0.1') return realFetch(url, init)
  if (u.href === 'https://music.apple.com/') return new Response('<script src="/assets/index~abc.js"></script>')
  if (u.pathname.startsWith('/assets/index~')) return new Response('x="eyJa.eyJb.sig"')
  const account = new Headers(init.headers).get('Music-User-Token')
  const offset = u.searchParams.get('offset')
  const sort = u.searchParams.get('sort')
  libraryCalls.push(`${u.pathname.split('/').pop()} ${offset} ${sort}`)
  if (refused.includes(sort)) return new Response('Invalid Parameter Value', { status: 400 })
  if (sort) return Response.json({ data: [{ id: 'p.s', attributes: { name: `${sort} ${offset} round ${round}` } }], next: '/more' })
  return Response.json({
    data: [{ id: `p.${offset}`, attributes: { name: `${account} ${offset} round ${round}` } }],
    next: '/more',
  })
}
test.after(() => {
  globalThis.fetch = realFetch
})

test('cached pages belong to one account, and a refresh drops all of them', async () => {
  const app = express()
  app.use('/cloud', cloudLibraryRouter)
  const server = http.createServer(app)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const page = async (query) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/cloud/playlists?${query}`)
    return (await res.json()).items[0].name
  }
  try {
    await writeSettings({ mediaUserToken: encryptSecret('anna') })
    assert.equal(await page('offset=0'), 'anna 0 round 1')
    assert.equal(await page('offset=100'), 'anna 100 round 1')
    round = 2
    assert.equal(await page('offset=0'), 'anna 0 round 1')
    assert.equal(await page('offset=0&refresh=1'), 'anna 0 round 2')
    assert.equal(await page('offset=100'), 'anna 100 round 2')

    await writeSettings({ mediaUserToken: encryptSecret('ben') })
    assert.equal(await page('offset=0'), 'ben 0 round 2')
  } finally {
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
  }
})

async function withServer(fn) {
  const app = express()
  app.use('/cloud', cloudLibraryRouter)
  const server = http.createServer(app)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    await fn(async (query) => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/cloud/${query}`)
      return { status: res.status, body: await res.json() }
    })
  } finally {
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
  }
}

test('an order is passed to Apple and cached on its own, and a refresh drops every order', async () => {
  await writeSettings({ mediaUserToken: encryptSecret('cleo') })
  await withServer(async (get) => {
    round = 1
    const name = async (query) => (await get(query)).body.items[0].name
    assert.equal(await name('playlists?offset=0'), 'cleo 0 round 1')
    assert.equal(await name('playlists?offset=0&sort=added&dir=down'), '-dateAdded 0 round 1')
    assert.equal(await name('playlists?offset=0&sort=added&dir=up'), 'dateAdded 0 round 1')
    assert.equal(await name('playlists?offset=0&sort=title'), 'name 0 round 1')
    assert.equal(await name('playlists?offset=100&sort=added&dir=down'), '-dateAdded 100 round 1')
    round = 2
    assert.equal(await name('playlists?offset=0&sort=added&dir=down'), '-dateAdded 0 round 1')
    assert.equal(await name('playlists?offset=0&sort=title&refresh=1'), 'name 0 round 2')
    assert.equal(await name('playlists?offset=100&sort=added&dir=down'), '-dateAdded 100 round 2')
    assert.equal(await name('playlists?offset=0'), 'cleo 0 round 2')
  })
})

test('without an order the request and the answer are as they always were', async () => {
  await withServer(async (get) => {
    libraryCalls = []
    const { body } = await get('albums?offset=0&refresh=1')
    assert.deepEqual(libraryCalls.filter((c) => c.startsWith('albums')), ['albums 0 null'])
    assert.deepEqual(Object.keys(body), ['items', 'next', 'total'])
  })
})

test('an unknown order is refused before Apple is asked', async () => {
  await withServer(async (get) => {
    libraryCalls = []
    for (const query of ['albums?sort=dateAdded', 'albums?sort=constructor', 'albums?sort=title&dir=-', 'playlists?sort=artist']) {
      assert.equal((await get(query)).status, 400, query)
    }
    assert.deepEqual(libraryCalls, [])
  })
})

test('an order Apple refuses gives the unsorted list, and is asked for only once', async () => {
  refused = ['artistName']
  await withServer(async (get) => {
    libraryCalls = []
    const first = await get('playlists?offset=0&sort=title')
    assert.equal(first.body.sorted, true)
    libraryCalls = []
    const songs = await get('songs?offset=0&sort=artist&dir=up')
    assert.equal(songs.status, 200)
    assert.equal(songs.body.sorted, false)
    assert.equal(songs.body.items.length, 1)
    await get('songs?offset=100&sort=artist&dir=up')
    assert.deepEqual(libraryCalls.filter((c) => c.startsWith('songs')), ['songs 0 artistName', 'songs 0 null', 'songs 100 null'])
  })
})
