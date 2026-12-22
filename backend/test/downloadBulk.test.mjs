import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import fsp from 'node:fs/promises'
import crypto from 'node:crypto'

// A fake amdp that delivers one track, so queued albums can really run.
const bin = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-dl-bulk-bin-'))
const tone = path.join(bin, 'tone.m4a')
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'alac', tone])
const script = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
script('MP4Box', 'echo "MP4Box - GPAC version 2.2"')
script('apple-music-dl', `echo "$*" >> "${bin}/runs"; d="Bulk Band/Fresh LP"; mkdir -p "$d"; cp "${tone}" "$d/01. New Song.m4a"`)
process.env.PATH = `${bin}:${process.env.PATH}`
const downloads = () => (fs.existsSync(`${bin}/runs`) ? fs.readFileSync(`${bin}/runs`, 'utf8') : '')
const wrapper = net.createServer((c) => c.destroy())
await new Promise((resolve) => wrapper.listen(0, '127.0.0.1', resolve))
process.env.AMDL_WRAPPER_HOST = '127.0.0.1'
for (const name of ['DECRYPT', 'M3U8', 'ACCOUNT']) process.env[`AMDL_WRAPPER_${name}_PORT`] = String(wrapper.address().port)
process.env.AMDL_WRAPPER_SUPERVISOR_PORT = '1'

const tmpConfig = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-dl-bulk-'))
const music = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-dl-bulk-music-'))
process.env.AMDL_CONFIG_DIR = tmpConfig
process.env.AMDL_MUSIC_PATH = music
process.env.AMDL_SECRET_KEY = crypto.randomBytes(32).toString('hex')

const { buildMinimalFlacWithTags } = await import('../lib/audioTags.mjs')

// The user's library already holds one of the catalog albums: a budget
// release that alacarte itself downloaded earlier.
const inLibraryDir = path.join(music, 'Bulk Band', 'Already There')
await fsp.mkdir(inLibraryDir, { recursive: true })
await fsp.writeFile(
  path.join(inLibraryDir, '01. Doubt.flac'),
  buildMinimalFlacWithTags({ isrc: 'CNA011200001', upc: '4895123400012' }),
)

// Fake Apple catalog: have1 is on disk, later3 is not out yet.
const album = (id, attrs, tracks) => ({
  id,
  type: 'albums',
  attributes: {
    name: attrs.name,
    artistName: 'Bulk Band',
    releaseDate: attrs.releaseDate || '2020-01-01',
    trackCount: tracks.length,
    upc: attrs.upc || null,
  },
  relationships: {
    artists: { data: [{ id: 'art1', type: 'artists', attributes: { name: 'Bulk Band' } }] },
    tracks: {
      data: tracks.map((t, i) => ({
        id: t.id,
        type: 'songs',
        attributes: {
          name: t.name,
          trackNumber: i + 1,
          isrc: t.isrc || null,
          ...(t.released ? { playParams: { id: t.id, kind: 'song' } } : {}),
        },
      })),
    },
  },
})

const catalog = {
  have1: album('have1', { name: 'Already There', upc: '4895123400012' }, [
    { id: 't1', name: 'Doubt', isrc: 'CNA011200001', released: true },
  ]),
  new2: album('new2', { name: 'Fresh LP', upc: '4895123400099' }, [
    { id: 't2', name: 'New Song', isrc: 'CNA0112000099', released: true },
  ]),
  later3: album('later3', { name: 'Future Cuts', releaseDate: '2027-01-01' }, [
    { id: 't3', name: 'Not Out Yet', released: false },
  ]),
}

const realFetch = globalThis.fetch
let appleCalls = 0
let down = false
globalThis.fetch = async (url) => {
  const u = String(url)
  appleCalls += 1
  if (down) throw new TypeError('fetch failed')
  if (u === 'https://music.apple.com') return new Response('<script src="/assets/index~abc.js"></script>')
  if (u.includes('/assets/index~')) return new Response('x="eyJa.eyJb.sig"')
  const id = u.match(/\/albums\/([^/?]+)/)?.[1]
  if (id && catalog[id]) return Response.json({ data: [catalog[id]] })
  throw new Error(`unexpected fetch in test: ${u}`)
}

const { ensureConfigDir, writeSettings } = await import('../lib/settingsStore.mjs')
const { loadSecretsAtBoot } = await import('../lib/secretKey.mjs')
await ensureConfigDir(tmpConfig)
loadSecretsAtBoot(tmpConfig)
await writeSettings({ language: 'en' })

const { invalidateLibraryCache } = await import('../lib/libraryIndex.mjs')
const { downloadRouter } = await import('../routes/download.mjs')
const { setQueuePaused, cancelAllJobs, __test__ } = await import('../lib/queue.mjs')
const { state } = __test__
const { appleGateway } = await import('../lib/appleGateway.mjs')
appleGateway.configure({ enabled: false })
setQueuePaused(true)
test.after(() => {
  globalThis.fetch = realFetch
  wrapper.close()
  return cancelAllJobs()
})

async function postBulk(body) {
  const app = express()
  app.use(express.json())
  app.use('/api/download', downloadRouter)
  const server = http.createServer(app)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const res = await realFetch(`http://127.0.0.1:${server.address().port}/api/download/bulk`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: res.status, json: await res.json() }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

function jobsFor(albumId) {
  return [...state.jobs.values()].filter((j) => j.albumId === albumId)
}

const picked = (id, name) => ({ id, name, artistName: 'Bulk Band', artworkTemplate: 'https://a.mzstatic.com/{w}x{h}.{f}', trackCount: 1 })

async function run(albumId) {
  const [job] = jobsFor(albumId)
  setQueuePaused(false)
  const deadline = Date.now() + 20_000
  while (job.status === 'queued' || job.status === 'running') {
    if (Date.now() > deadline) throw new Error('job did not finish')
    await new Promise((r) => setTimeout(r, 25))
  }
  setQueuePaused(true)
  return job
}

test('bulk queues every album at once without asking Apple', async () => {
  const albums = Array.from({ length: 200 }, (_, i) => picked(`many${i}`, `Album ${i}`))
  const res = await postBulk({ albums: [...albums, albums[0]], quality: 'alac' })
  assert.deepEqual(res, { status: 202, json: { queued: 200 } })
  assert.equal(appleCalls, 0)
  assert.deepEqual(state.queue.map((id) => state.jobs.get(id).albumId), albums.map((a) => a.id))
  const [job] = jobsFor('many7')
  assert.equal(job.albumTitle, 'Album 7')
  assert.equal(job.artist, 'Bulk Band')
  assert.equal(job.artworkUrl, 'https://a.mzstatic.com/600x600.jpg')
  assert.equal(job.quality, 'alac')
  assert.deepEqual((await postBulk({ albums, quality: 'alac' })).json, { queued: 0 }, 'nothing is queued twice')
  await cancelAllJobs()
})

test('an album is looked up when its turn comes', async () => {
  await postBulk({ albums: [picked('new2', 'Shown name')], quality: 'flac' })
  const job = await run('new2')
  assert.equal(job.status, 'done', job.error)
  assert.equal(job.albumTitle, 'Fresh LP')
  assert.equal(job.upc, '4895123400099')
  assert.ok(fs.existsSync(path.join(music, 'Bulk Band', 'Fresh LP', '01. New Song.flac')))
  assert.match(downloads(), /album\/_\/new2/)
})

test('an owned or unreleased album ends without a download', async () => {
  await postBulk({ albums: [picked('have1', 'Already There'), picked('later3', 'Future Cuts')], quality: 'flac' })
  const owned = await run('have1')
  assert.equal(owned.status, 'done')
  assert.equal(owned.message, 'Already in library')
  const unreleased = await run('later3')
  assert.equal(unreleased.unavailable, true)
  assert.match(unreleased.error, /^Not released yet/)
  assert.doesNotMatch(downloads(), /have1|later3/)
})

test('an album Apple could not be asked about keeps its lookup for a retry', async () => {
  await fsp.rm(path.join(music, 'Bulk Band', 'Fresh LP'), { recursive: true })
  invalidateLibraryCache()
  state.jobs.clear()
  down = true
  await postBulk({ albums: [picked('new2', 'Fresh LP')], quality: 'flac' })
  const failed = await run('new2')
  assert.equal(failed.status, 'failed')
  assert.equal(failed.failedService, 'apple')
  assert.equal(failed.needsLookup, true)
  down = false
})

test('bulk rejects a request without albums', async () => {
  for (const body of [{}, { albums: [] }, { albums: [{ name: 'no id' }] }]) {
    const res = await postBulk(body)
    assert.equal(res.status, 400)
    assert.equal(res.json.error, 'albums required')
  }
})
