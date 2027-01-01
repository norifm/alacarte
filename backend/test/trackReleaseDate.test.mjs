import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import fsp from 'node:fs/promises'

process.env.AMDL_CONFIG_DIR = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-release-date-'))
process.env.APPLE_GATEWAY_INTERVAL_MS = '0'
process.env.APPLE_GATEWAY_MIN_INTERVAL_MS = '0'

const song = (id, attributes) => ({ id, type: 'songs', attributes: { name: id, artistName: 'Band', ...attributes } })

const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url))
  if (u.hostname === '127.0.0.1') return realFetch(url, init)
  if (u.href === 'https://music.apple.com/') return new Response('<script src="/assets/index~abc.js"></script>')
  if (u.pathname.includes('/assets/index~')) return new Response('x="eyJa.eyJb.sig"')
  return Response.json({ results: { songs: { data: [song('1', { releaseDate: '1997-05-21' }), song('2', {})] } } })
}
test.after(() => {
  globalThis.fetch = realFetch
})

const { searchRouter } = await import('../routes/search.mjs')
const { normalizePlaylist } = await import('../lib/appleApi.mjs')
const { normalizeLibraryTrack } = await import('../lib/appleLibraryApi.mjs')

test('songs in search results have their release date', async () => {
  const app = express()
  app.use('/search', searchRouter)
  const server = http.createServer(app)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    const res = await realFetch(`http://127.0.0.1:${server.address().port}/search?q=band`)
    assert.deepEqual((await res.json()).songs.map((s) => s.releaseDate), ['1997-05-21', null])
  } finally {
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
  }
})

test('playlist tracks have their release date', () => {
  const playlist = normalizePlaylist({
    id: 'pl.1',
    attributes: { name: 'Mix' },
    relationships: { tracks: { data: [song('1', { releaseDate: '1997-05-21' }), song('2', {})] } },
  })
  assert.deepEqual(playlist.tracks.map((t) => t.releaseDate), ['1997-05-21', null])
})

test('library playlist tracks use the catalog date, then their own', () => {
  const own = { id: 'i.1', attributes: { name: 'Song', releaseDate: '1997' } }
  const matched = { ...own, relationships: { catalog: { data: [song('1', { releaseDate: '1997-05-21' })] } } }
  assert.equal(normalizeLibraryTrack(matched).releaseDate, '1997-05-21')
  assert.equal(normalizeLibraryTrack(own).releaseDate, '1997')
  assert.equal(normalizeLibraryTrack({ id: 'i.2', attributes: { name: 'Song' } }).releaseDate, null)
})
