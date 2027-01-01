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
const { applyAppleGatewaySettings } = await import('../lib/appleGatewaySettings.mjs')
await writeSettings({ appleGatewayEnabled: false })
await applyAppleGatewaySettings()
const { cloudLibraryRouter } = await import('../routes/cloudLibrary.mjs')
const { playlistRouter } = await import('../routes/playlist.mjs')
const { settingsRouter } = await import('../routes/settings.mjs')
const { dropCloudLists, iterateCloudList } = await import('../lib/cloudLists.mjs')
const { getDb } = await import('../lib/db.mjs')
const { currentLane } = await import('../lib/appleGateway.mjs')
const { onEvent } = await import('../lib/eventBus.mjs')

// An Apple Music library. Apple's own order is the one of the array.
let library = []
let calls = []
let lanes = []
let dates = new Map()
let modified = '2024-01-01'
let searches = []
let hold = null // a promise the pages after the first wait for
let refuse = null
const pad = (n) => String(n).padStart(3, '0')
const song = (n, more = {}) => ({
  id: `l.${n}`,
  attributes: {
    name: `Name ${pad(n)}`,
    artistName: `Artist ${pad(999 - n)}`,
    dateAdded: new Date(Date.UTC(2020, 0, 1 + ((n * 7) % 400))).toISOString(),
    playParams: { catalogId: String(1000000 + n) },
    ...more,
  },
})
const fill = (count) => {
  library = Array.from({ length: count }, (_, n) => song(n))
}

const realFetch = globalThis.fetch
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url))
  if (u.hostname === '127.0.0.1') return realFetch(url, init)
  if (u.href === 'https://music.apple.com/') return new Response('<script src="/assets/index~abc.js"></script>')
  if (u.pathname.startsWith('/assets/index~')) return new Response('x="eyJa.eyJb.sig"')
  const q = u.searchParams
  if (u.pathname.endsWith('/search')) {
    searches.push(q.get('term'))
    const name = q.get('term').replace('Somebody ', '')
    const data = name.startsWith('Found') ? [{ id: '77777777', attributes: { name, artistName: 'Somebody' } }] : []
    return Response.json({ results: { [q.get('types')]: { data } } })
  }
  if (u.pathname.endsWith('/playlists/p.1')) {
    calls.push('playlist')
    return Response.json({ data: [{ id: 'p.1', attributes: { name: 'Mix', lastModifiedDate: modified } }] })
  }
  const offset = Number(q.get('offset'))
  const sort = q.get('sort')
  calls.push(`${offset} ${sort}`)
  lanes.push(currentLane())
  if (refuse) return refuse()
  if (offset && !sort) await hold
  let items = library
  const date = (raw) => dates.get(raw.id) ?? Date.parse(raw.attributes.dateAdded)
  if (sort === '-dateAdded') items = [...library].sort((a, b) => date(b) - date(a))
  const end = offset + Number(q.get('limit'))
  return Response.json({
    data: items.slice(offset, end),
    meta: { total: items.length },
    ...(end < items.length ? { next: '/more' } : {}),
  })
}

const app = express()
app.use(express.json())
app.use('/cloud', cloudLibraryRouter)
app.use('/settings', settingsRouter)
app.use('/playlist', playlistRouter)
const server = http.createServer(app)
await new Promise((r) => server.listen(0, '127.0.0.1', r))
test.after(() => {
  globalThis.fetch = realFetch
  server.closeAllConnections()
  server.close()
})

const ask = async (query, init) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${query}`, init)
  return { status: res.status, body: await res.json() }
}
const get = async (query) => (await ask(`/cloud/${query}`)).body
const names = (page) => page.items.map((item) => item.name)
const settle = () => new Promise((r) => setTimeout(r, 30))
const account = (token) => writeSettings({ mediaUserToken: encryptSecret(token) })
const fresh = async (count) => {
  dropCloudLists()
  await account('anna')
  fill(count)
  hold = null
  refuse = null
  dates = new Map()
  calls = []
  lanes = []
  searches = []
}
// Everything a page that scrolls to the end would show.
async function scroll(kind, sort = '') {
  let shown = []
  let page = await get(`${kind}?${sort}`)
  for (;;) {
    shown = [...shown.slice(0, page.offset), ...page.items]
    if (page.next === null) return shown
    page = await get(`${kind}?offset=${page.next}&list=${page.list}&${sort}`)
  }
}

test('the list is read once, and every order and page comes from it', async () => {
  await fresh(250)
  const first = await get('albums')
  assert.deepEqual([first.items.length, first.offset, first.next, first.total], [100, 0, 100, 250])
  assert.equal((await scroll('albums')).length, 250)
  await settle()
  assert.deepEqual(calls, ['0 null', '100 null', '200 null'])
  const apple = library.map((raw) => raw.attributes.name)
  assert.deepEqual((await scroll('albums')).map((i) => i.name), apple)
  assert.deepEqual((await scroll('albums', 'sort=title&dir=down')).map((i) => i.name), [...apple].reverse())
  assert.deepEqual((await scroll('albums', 'sort=artist&dir=up')).map((i) => i.name), [...apple].reverse())
  const added = (await scroll('albums', 'sort=added&dir=down')).map((i) => i.dateAdded)
  assert.deepEqual(added, [...added].sort().reverse())
  assert.equal(calls.length, 3)
})

test('the first page does not wait for the rest, and another order is answered by Apple meanwhile', async () => {
  await fresh(450)
  const gate = Promise.withResolvers()
  hold = gate.promise
  const first = await get('albums')
  assert.equal(first.items.length, 100)
  const added = await get('albums?sort=added&dir=down')
  assert.match(added.list, /^apple:/)
  const more = await get(`albums?sort=added&dir=down&offset=100&list=${added.list}`)
  assert.equal(more.list, added.list)
  assert.equal(more.offset, 100)

  // Apple does not sort by artist, so that one waits for everything.
  const artist = get('albums?sort=artist&dir=up')
  gate.resolve()
  assert.equal(names(await artist)[0], 'Name 449')
  await settle()

  const after = await get(`albums?sort=added&dir=down&offset=200&list=${more.list}`)
  assert.deepEqual([after.offset, after.items.length, after.next], [0, 300, 300], 'the whole list takes over from the top')
  assert.equal((await get(`albums?offset=100&list=${first.list}`)).offset, 100)
})

test('only what someone waits for is asked for ahead of others', async () => {
  await fresh(350)
  await get('albums')
  await settle()
  assert.deepEqual(lanes, ['interactive', 'background', 'background', 'background'])
})

test('a refresh reads everything again, and a page of the old list starts over', async () => {
  await fresh(250)
  await scroll('albums')
  await settle()
  const old = await get('albums')
  library.unshift(song(900, { name: 'New' }))
  assert.equal(names(await get('albums'))[0], 'Name 000')
  const events = []
  const off = onEvent((event) => events.push(event))
  const page = await get('albums?refresh=1')
  assert.equal(names(page)[0], 'New')
  await settle()
  off()
  assert.deepEqual(events.map((e) => [e.type, e.data.kind, e.data.list]), [['cloud-library.updated', 'albums', page.list]])
  const next = await get(`albums?offset=100&list=${old.list}`)
  assert.deepEqual([next.offset, next.items.length, names(next)[0]], [0, 200, 'New'])
})

const age = (ms) => getDb().prepare('UPDATE cloud_lists SET checked_at = checked_at - ?').run(ms)
test('a refresh that finds the same library keeps the list, with the covers as they are now', async () => {
  await fresh(150)
  const sign = (n) => {
    library[3].attributes.artwork = { url: `https://store.example/image?X-Amz-Date=${n}` }
  }
  sign(1)
  const { list } = await get('albums')
  await settle()
  sign(2)
  const events = []
  const off = onEvent((event) => events.push(event))
  await get('albums?refresh=1')
  await settle()
  off()
  const page = await get(`albums?offset=0&list=${list}`)
  assert.equal(page.list, list)
  assert.match(page.items[3].artworkTemplate, /Date=2$/)
  assert.deepEqual(events, [])
  const pages = getDb().prepare('SELECT version, page FROM cloud_list_pages ORDER BY page').all()
  assert.deepEqual(pages.map((row) => [row.version, row.page]), [[list, 0], [list, 1]])
})

test('a stored list is there after a restart, and is compared with Apple once it is old', async () => {
  await fresh(250)
  const { list } = await get('albums')
  await settle()
  age(60 * 60 * 1000)
  const stored = getDb().prepare('SELECT * FROM cloud_lists').all()
  assert.equal(stored.length, 1)
  assert.equal(stored[0].version, list)
  assert.ok(!JSON.stringify(stored).includes('anna'), 'the token itself is not stored')

  const { execFileSync } = await import('node:child_process')
  const script = `
    const seen = []
    globalThis.fetch = async (url) => {
      const u = new URL(String(url))
      if (u.href === 'https://music.apple.com/') return new Response('<script src="/assets/index~abc.js"></script>')
      if (u.pathname.startsWith('/assets/index~')) return new Response('x="eyJa.eyJb.sig"')
      seen.push(u.searchParams.get('offset') + ' ' + u.searchParams.get('sort'))
      return Response.json({ data: [{ id: 'l.3', attributes: {} }], meta: { total: 250 }, next: '/more' })
    }
    const { readCloudList } = await import('./lib/cloudLists.mjs')
    const account = { mediaUserToken: 'anna', storefront: '${stored[0].account.split('|')[1]}', language: '${stored[0].account.split('|')[2]}' }
    const page = await readCloudList(account, 'albums', { offset: 100, limit: 100, sort: null, from: '${list}' })
    await new Promise((r) => setTimeout(r, 300))
    await readCloudList(account, 'albums', { offset: 0, limit: 100, sort: { key: 'title', dir: 'down' }, from: null })
    console.log('RESULT' + JSON.stringify({ list: page.list, offset: page.offset, count: page.items.length, seen }))
  `
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: path.join(import.meta.dirname, '..'),
    env: process.env,
    encoding: 'utf8',
  })
  const result = JSON.parse(out.split('RESULT')[1])
  assert.deepEqual(result, { list, offset: 100, count: 100, seen: ['0 -dateAdded'] }, 'one look at the newest is enough')
})

test('another account and signing out leave nothing behind', async () => {
  await fresh(150)
  await get('albums')
  await settle()
  library = [song(1, { name: 'Of Ben' })]
  await account('ben')
  assert.deepEqual(names(await get('albums')), ['Of Ben'])
  await settle()
  const count = (table) => getDb().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n
  assert.deepEqual([count('cloud_lists'), count('cloud_list_pages')], [1, 1])
  await ask('/settings/media-user-token', { method: 'DELETE' })
  assert.deepEqual([count('cloud_lists'), count('cloud_list_pages')], [0, 0])
  assert.equal((await ask('/cloud/albums')).status, 412)
})

test('names sort the way Apple sorts them, and undated items go last', async () => {
  await fresh(0)
  const titles = ['10', '2', 'The Chronic', 'Élan', 'apple', 'A Great Chaos', '“Heroes”', 'Banana', '#1', 'A', 'an']
  library = titles.map((name, i) => song(i, { name, artistName: i % 2 ? 'The B' : 'a', dateAdded: i === 3 ? null : `2024-01-${pad(i + 1).slice(1)}T00:00:00Z` }))
  await get('albums')
  const sorted = names(await get('albums?sort=title'))
  assert.deepEqual(sorted, ['A', 'an', 'apple', 'Banana', 'The Chronic', 'Élan', 'A Great Chaos', '“Heroes”', '#1', '2', '10'])
  assert.deepEqual(names(await get('albums?sort=title&dir=down')), [...sorted].reverse())
  for (const dir of ['up', 'down']) assert.equal(names(await get(`albums?sort=added&dir=${dir}`)).at(-1), 'Élan')
  const byArtist = (await get('albums?sort=artist&dir=down')).items
  assert.deepEqual(byArtist.map((i) => i.artistName), [...Array(5).fill('The B'), ...Array(6).fill('a')])
  assert.deepEqual(names({ items: byArtist.slice(0, 5) }), ['A', 'Banana', 'Élan', 'A Great Chaos', '2'], 'equal ones by title')
})

test('songs by date follow Apple, page by page at first and from here once the order is read', async () => {
  await fresh(250)
  const byDate = [...library].sort((a, b) => (a.attributes.dateAdded < b.attributes.dateAdded ? 1 : -1)).map((raw) => raw.id)
  for (const raw of library) delete raw.attributes.dateAdded
  dates = new Map(byDate.map((id, i) => [id, -i]))
  await get('songs')
  await settle()
  const ids = (items) => items.map((item) => item.libraryId)
  const first = await get('songs?sort=added&dir=down')
  assert.match(first.list, /^apple:/)
  assert.deepEqual(ids(first.items), byDate.slice(0, 100))
  await settle()
  const more = await get(`songs?sort=added&dir=down&offset=100&list=${first.list}`)
  assert.deepEqual([more.offset, more.list], [0, first.list.slice('apple:'.length)])
  assert.deepEqual(ids(more.items), byDate.slice(0, 200))
  calls = []
  assert.deepEqual(ids(await scroll('songs', 'sort=added&dir=down')), byDate)
  assert.deepEqual(ids(await scroll('songs', 'sort=added&dir=up')), [...byDate].reverse())
  assert.deepEqual(calls, [])
})

test('missing catalog ids are looked up after the answer, once, and the page hears of them', async () => {
  await fresh(0)
  library = ['Found it', 'Uploaded'].map((name, i) => song(i, { name, artistName: 'Somebody', playParams: { id: `l.${i}` } }))
  const events = []
  const off = onEvent((event) => events.push(event))
  const first = await get('albums')
  assert.deepEqual(first.items.map((i) => [i.catalogId, i.downloadable]), [[null, false], [null, false]])
  await settle()
  off()
  assert.equal(events.length, 1)
  assert.equal(events[0].type, 'cloud-library.matched')
  assert.deepEqual(JSON.parse(JSON.stringify(events[0].data)), {
    kind: 'albums',
    items: [{ libraryId: 'l.0', catalogId: '77777777' }],
  })
  const again = await get('albums?refresh=1')
  assert.deepEqual(again.items.map((i) => i.catalogId), ['77777777', null])
  await settle()
  assert.deepEqual(searches, ['Somebody Found it', 'Somebody Uploaded'], 'a miss is remembered too')
})

test('a download of everything gets each item once, with its catalog id', async () => {
  await fresh(230)
  library.push(song(230, { name: 'Found late', artistName: 'Somebody', playParams: {} }))
  const got = []
  for await (const item of iterateCloudList({ mediaUserToken: 'anna', storefront: 'us', language: 'en-US' }, 'albums')) got.push(item)
  assert.equal(new Set(got.map((i) => i.libraryId)).size, 231)
  assert.equal(got.at(-1).catalogId, '77777777')
  assert.equal(got.length, 231)
})

test('an unknown order is refused before Apple is asked', async () => {
  await fresh(1)
  for (const query of ['albums?sort=dateAdded', 'albums?sort=constructor', 'albums?sort=title&dir=-', 'playlists?sort=artist']) {
    assert.equal((await ask(`/cloud/${query}`)).status, 400, query)
  }
  assert.deepEqual(calls, [])
})

test('a token Apple refuses is not taken for a lost session, and a failed first page can be asked for again', async () => {
  await fresh(3)
  refuse = () => new Response('no', { status: 403 })
  assert.equal((await ask('/cloud/albums')).status, 412)
  refuse = () => new Response('no', { status: 500 })
  assert.equal((await ask('/cloud/albums?sort=title')).status, 500)
  refuse = null
  assert.equal((await get('albums')).items.length, 3)
})

test('a library playlist is read again only when it has changed', async () => {
  await fresh(150)
  const visit = async () => (await ask('/playlist/library/p.1')).body.playlist.tracks.length
  hold = settle() // long enough for both to ask at the same time
  assert.deepEqual(await Promise.all([visit(), visit()]), [150, 150])
  assert.deepEqual(calls, ['playlist', '0 null', '100 null'])
  calls = []
  assert.equal(await visit(), 150)
  assert.deepEqual(calls, ['playlist'])
  library.pop()
  modified = '2024-02-02'
  assert.equal(await visit(), 149)
  await ask('/settings/media-user-token', { method: 'DELETE' })
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM cloud_playlists').get().n, 0)
})
