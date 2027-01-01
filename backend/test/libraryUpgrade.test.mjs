import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import express from 'express'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const tmp = (name) => fsp.mkdtemp(path.join(os.tmpdir(), `alacarte-upgrade-${name}-`))
const fixtures = await tmp('fixtures')

function tone(name, codec, seconds, tags = {}) {
  const file = path.join(fixtures, name)
  const meta = Object.entries(tags).flatMap(([k, v]) => ['-metadata', `${k}=${v}`])
  const mp4 = name.endsWith('.m4a') ? ['-movflags', 'use_metadata_tags'] : []
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, '-c:a', codec, ...mp4, ...meta, file])
  return file
}

const appleTags = { title: 'Song', artist: 'Band', album: 'Record', album_artist: 'Band', track: '1' }
tone('lossless.m4a', 'alac', 10, appleTags)
tone('short.m4a', 'alac', 2, appleTags)
tone('fallback.m4a', 'aac', 10, appleTags)

// The fake amdp delivers whatever fixture the test names and counts its runs.
const bin = await tmp('bin')
const script = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
script('MP4Box', 'echo "MP4Box - GPAC version 2.2"')
script(
  'apple-music-dl',
  `echo "$*" >> "${fixtures}/runs"
d="Band/Record"; mkdir -p "$d"
cp "${fixtures}/$(cat "${fixtures}/delivers")" "$d/01. Song.m4a"
echo '[00:01.00]new' > "$d/01. Song.lrc"
echo "Track 1 of 1: Song"`,
)
process.env.PATH = `${bin}:${process.env.PATH}`

const servers = []
for (const name of ['DECRYPT', 'M3U8', 'ACCOUNT']) {
  const s = net.createServer((c) => c.destroy())
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  servers.push(s)
  process.env[`AMDL_WRAPPER_${name}_PORT`] = String(s.address().port)
}
const music = await tmp('music')
const config = await tmp('config')
Object.assign(process.env, {
  AMDL_CONFIG_DIR: config,
  AMDL_MUSIC_PATH: music,
  AMDL_SECRET_KEY: crypto.randomBytes(32).toString('hex'),
  AMDL_WRAPPER_HOST: '127.0.0.1',
  AMDL_WRAPPER_SUPERVISOR_PORT: '1',
})

// One song on Apple Music; tests change its attributes.
let song
const resetSong = () => {
  song = {
    name: 'Song', artistName: 'Band', albumName: 'Record', isrc: 'QZ0000000001', durationInMillis: 10_000,
    audioTraits: ['lossless', 'lossy-stereo'], playParams: { id: '11' }, trackNumber: 1,
    url: 'https://music.apple.com/us/album/song/1?i=11',
  }
}
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => {
  const u = new URL(String(url))
  if (u.href === 'https://music.apple.com/') return new Response('<script src="/assets/index~abc.js"></script>')
  if (u.pathname.startsWith('/assets/index~')) return new Response('x="eyJa.eyJb.sig"')
  const album = { id: '1', type: 'albums', attributes: { name: song.albumName, artistName: 'Band', upc: '000000000001', trackCount: 1 } }
  const track = { id: '11', type: 'songs', attributes: song }
  if (u.pathname.endsWith('/albums/1')) {
    return Response.json({ data: [{ ...album, relationships: { tracks: { data: [track] }, artists: { data: [] } } }] })
  }
  if (u.pathname.endsWith('/search')) return Response.json({ results: { songs: { data: [track] } } })
  const isrc = u.searchParams.get('filter[isrc]')
  if (isrc) return Response.json({ data: isrc === song.isrc ? [{ ...track, relationships: { albums: { data: [album] } } }] : [] })
  return Response.json({ data: [] })
}

const { ensureConfigDir, writeSettings } = await import('../lib/settingsStore.mjs')
const { loadSecretsAtBoot } = await import('../lib/secretKey.mjs')
await ensureConfigDir(config)
loadSecretsAtBoot(config)
await writeSettings({ language: 'en', quality: 'flac' })
const { appleGateway } = await import('../lib/appleGateway.mjs')
appleGateway.configure({ enabled: false })
const { __test__, enqueueUpgrades, setQueuePaused } = await import('../lib/queue.mjs')
const { invalidateLibraryCache, scanLibrary } = await import('../lib/libraryIndex.mjs')
const { upgradeGroups } = await import('../lib/libraryUpgrade.mjs')
const { checkedUpgradeGroups } = await import('../lib/upgradeCheck.mjs')
const { readAudioIdentityTags, readTrackTags } = await import('../lib/audioTags.mjs')
const { libraryRouter } = await import('../routes/library.mjs')
const { state } = __test__

test.after(() => {
  globalThis.fetch = realFetch
  for (const s of servers) s.close()
})

const album = path.join(music, 'Band', 'Record')
const inAlbum = (name) => path.join(album, name)
const read = (file) => fsp.readFile(file, 'utf8')

test.beforeEach(async () => {
  resetSong()
  await writeSettings({ quality: 'flac' })
  await fsp.writeFile(path.join(fixtures, 'delivers'), 'lossless.m4a')
  await fsp.writeFile(path.join(fixtures, 'runs'), '')
  for (const entry of await fsp.readdir(music)) await fsp.rm(path.join(music, entry), { recursive: true })
  await fsp.mkdir(album, { recursive: true })
  invalidateLibraryCache()
})

let made = 0
async function put(file, codec, tags, seconds = 10) {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  made += 1
  await fsp.copyFile(tone(`own-${made}${path.extname(file)}`, codec, seconds, tags), file)
}

async function upgrade(id = 'Band/Record') {
  const [queued] = await enqueueUpgrades([id])
  assert.ok(queued, 'nothing was queued')
  const job = state.jobs.get(queued.id)
  const deadline = Date.now() + 20_000
  while (job.status === 'queued' || job.status === 'running' || state.active.size > 0) {
    if (Date.now() > deadline) throw new Error('job did not finish')
    await new Promise((r) => setTimeout(r, 25))
  }
  return job
}

const downloads = async () => (await read(path.join(fixtures, 'runs'))).split('\n').filter(Boolean)

async function assertKept(file, before, job, reason) {
  assert.equal(job.status, 'failed')
  assert.match(job.error, reason)
  assert.deepEqual(await fsp.readFile(file), before)
  assert.deepEqual((await fsp.readdir(path.dirname(file))).filter((f) => /flac|tmp/.test(f)), [])
}

const own = { ...appleTags, ISRC: 'QZ0000000001' }

test('an aac track is replaced by a flac of the same name, and playlists follow', async () => {
  await put(inAlbum('07 my name.m4a'), 'aac', { ...own, album: 'RECORD', album_artist: 'The Band' })
  await fsp.writeFile(inAlbum('07 my name.lrc'), 'edited')
  await fsp.writeFile(inAlbum('.alacarte-version'), 'aac')
  await fsp.mkdir(path.join(music, 'Playlists'))
  const m3u = path.join(music, 'Playlists', 'Mix.m3u8')
  await fsp.writeFile(m3u, '#EXTM3U\n../Other/X/07 my name.m4a\r\n../Band/Record/07 my name.m4a\r\n')

  const job = await upgrade()
  assert.equal(job.status, 'done', job.error)
  assert.equal(job.message, 'Upgraded 1 track to FLAC')
  assert.deepEqual((await fsp.readdir(album)).sort(), ['.alacarte-version', '07 my name.flac', '07 my name.lrc'])
  assert.equal(await read(inAlbum('07 my name.lrc')), 'edited')
  assert.equal(await read(inAlbum('.alacarte-version')), 'lossless')
  assert.equal(await read(m3u), '#EXTM3U\n../Other/X/07 my name.m4a\r\n../Band/Record/07 my name.flac\r\n')
  const tags = await readTrackTags(inAlbum('07 my name.flac'))
  assert.equal(tags.album, 'RECORD')
  assert.equal(tags.albumArtist, 'The Band')
  assert.equal(tags.isrc, 'QZ0000000001')
  assert.deepEqual(upgradeGroups(await scanLibrary()), [])
})

test('with alac as the quality the m4a is replaced in place', async () => {
  await writeSettings({ quality: 'alac' })
  await put(inAlbum('01. Song.m4a'), 'aac', own)
  const job = await upgrade()
  assert.equal(job.status, 'done', job.error)
  assert.equal((await readAudioIdentityTags(inAlbum('01. Song.m4a'))).codec, 'alac')
  assert.equal(await read(inAlbum('01. Song.lrc')), '[00:01.00]new\n')
})

test('the old file stays when the downloader falls back to aac', async () => {
  await fsp.writeFile(path.join(fixtures, 'delivers'), 'fallback.m4a')
  await put(inAlbum('01. Song.m4a'), 'aac', own)
  const before = await fsp.readFile(inAlbum('01. Song.m4a'))
  await assertKept(inAlbum('01. Song.m4a'), before, await upgrade(), /no lossless version/)
  assert.equal((await downloads()).length, 1)
  const [group] = await checkedUpgradeGroups()
  assert.deepEqual([group.upgradeable, group.unchecked], [[], []], 'it is not offered again')
})

test('the old file stays when the download is cut short', async () => {
  await fsp.writeFile(path.join(fixtures, 'delivers'), 'short.m4a')
  await put(inAlbum('01. Song.m4a'), 'aac', own)
  const before = await fsp.readFile(inAlbum('01. Song.m4a'))
  await assertKept(inAlbum('01. Song.m4a'), before, await upgrade(), /incomplete/)
})

test('nothing is downloaded for a track without a lossless version or on another album', async () => {
  await put(inAlbum('01. Song.m4a'), 'aac', own)
  const before = await fsp.readFile(inAlbum('01. Song.m4a'))
  song.audioTraits = ['lossy-stereo']
  await assertKept(inAlbum('01. Song.m4a'), before, await upgrade(), /no lossless version/)
  resetSong()
  song.albumName = 'Greatest Hits'
  await assertKept(inAlbum('01. Song.m4a'), before, await upgrade(), /not found/i)
  assert.deepEqual(await downloads(), [])
})

test('a file without an isrc needs the same title, artist, album and length', async () => {
  const file = inAlbum('01. Song.mp3')
  await put(file, 'libmp3lame', appleTags)
  const before = await fsp.readFile(file)
  for (const other of [{ durationInMillis: 20_000 }, { name: 'Song (Live)' }, { artistName: 'Someone' }, { albumName: 'Live' }]) {
    resetSong()
    Object.assign(song, other)
    await assertKept(file, before, await upgrade(), /not found/i)
  }
  assert.deepEqual(await downloads(), [])
  resetSong()
  const job = await upgrade()
  assert.equal(job.status, 'done', job.error)
  assert.ok((await fsp.readdir(album)).includes('01. Song.flac'))
  assert.ok(!(await fsp.readdir(album)).includes('01. Song.mp3'))
})

test('an album keeps the tracks that fail and upgrades the rest', async () => {
  await put(inAlbum('01. Song.m4a'), 'aac', own)
  await put(inAlbum('02. Gone.m4a'), 'aac', { ...own, title: 'Gone', ISRC: 'QZ0000000002' })
  await fsp.writeFile(inAlbum('.alacarte-version'), 'aac')
  const job = await upgrade()
  assert.equal(job.status, 'done', job.error)
  assert.equal(job.stats.failedTracks, 1)
  assert.match(job.message, /Upgraded 1 track to FLAC · 1 failed \(not found/i)
  const files = (await fsp.readdir(album)).filter((f) => /\.(flac|m4a)$/.test(f)).sort()
  assert.deepEqual(files, ['01. Song.flac', '02. Gone.m4a'])
  assert.equal(await read(inAlbum('.alacarte-version')), 'aac')
})

test('only lossy files without a lossless copy next to them are offered', async () => {
  await put(inAlbum('01. Song.m4a'), 'aac', own)
  await put(inAlbum('02. Two.m4a'), 'alac', { title: 'Two' })
  await put(inAlbum('03. Three.mp3'), 'libmp3lame', { title: 'Three' })
  await put(inAlbum('03. Three.flac'), 'flac', { title: 'Three' })
  await put(path.join(music, 'Band', 'Record (AAC)', '01. Song.m4a'), 'aac', own)
  await put(path.join(music, 'Band', 'Singles', 'Loose.mp3'), 'libmp3lame', { title: 'Loose' })
  const index = await scanLibrary()
  assert.deepEqual(
    upgradeGroups(index).map(({ id, kind, formats, files }) => ({ id, kind, formats, files })),
    [
      { id: 'Band/Singles/Loose.mp3', kind: 'single', formats: ['mp3'], files: ['Band/Singles/Loose.mp3'] },
      { id: 'Band/Record', kind: 'album', formats: ['aac'], files: ['Band/Record/01. Song.m4a'] },
    ],
  )
  // Also from the cached rows.
  assert.deepEqual((await scanLibrary()).albumDirs.get('Band/Record').formats, ['aac', 'alac', 'flac', 'mp3'])
  assert.equal((await scanLibrary()).singles[0].format, 'mp3')
})

test('only checked tracks can be upgraded, and answers last until the file changes', async () => {
  await put(inAlbum('01. Song.m4a'), 'aac', own)
  await put(inAlbum('02. Gone.m4a'), 'aac', { ...own, title: 'Gone', ISRC: 'QZ0000000002' })
  await put(path.join(music, 'Local', 'Demo', '01. Tape.mp3'), 'libmp3lame', { title: 'Tape', artist: 'Local', album: 'Demo' })
  await setQueuePaused(true)
  const app = express()
  app.use(express.json())
  app.use('/api/library', libraryRouter)
  const server = http.createServer(app)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const call = async (route = '', body) => {
    const res = await realFetch(`http://127.0.0.1:${server.address().port}/api/library/upgrades${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    })
    return { status: res.status, ...(await res.json()) }
  }
  const counts = async () =>
    Object.fromEntries((await call()).groups.map((g) => [g.id, [g.trackCount, g.upgradeable, g.unchecked]]))
  const settled = async () => {
    let status = (await call()).check
    while (status.running) {
      await new Promise((r) => setTimeout(r, 10))
      status = (await call()).check
    }
    return status
  }
  const check = async () => {
    assert.equal((await call('/check', {})).status, 202)
    return settled()
  }
  const ids = ['Band/Record', 'Local/Demo', 'Band/Nope']
  try {
    // Asking for the list checks it. A failed lookup is no answer, and is not
    // tried again by the next look at the list.
    const { fetch } = globalThis
    globalThis.fetch = async () => new Response('', { status: 500 })
    assert.deepEqual(await counts(), { 'Band/Record': [2, 0, 2], 'Local/Demo': [1, 0, 1] })
    const failed = await settled()
    assert.deepEqual([failed.failed, failed.auto, failed.running], [3, true, false])
    globalThis.fetch = fetch
    assert.equal((await call('', { ids: [] })).status, 400)
    assert.deepEqual(await call('', { ids }), { status: 202, queued: 0 })
    assert.equal((await call()).check.running, false)
    assert.deepEqual(await counts(), { 'Band/Record': [2, 0, 2], 'Local/Demo': [1, 0, 1] })

    const done = await check()
    assert.deepEqual([done.checked, done.total, done.failed], [3, 3, 0])
    assert.deepEqual(await counts(), { 'Band/Record': [2, 1, 0], 'Local/Demo': [1, 0, 0] })
    assert.equal((await check()).total, 0)
    assert.deepEqual(await downloads(), [])

    await put(path.join(music, 'Local', 'Demo', '01. Tape.mp3'), 'libmp3lame', { title: 'Other', artist: 'Local', album: 'Demo' }, 5)
    assert.deepEqual((await counts())['Local/Demo'], [1, 0, 1])

    assert.deepEqual(await call('', { ids }), { status: 202, queued: 1 })
    const job = [...state.jobs.values()].find((j) => j.kind === 'upgrade' && j.status === 'queued')
    assert.deepEqual(job.upgradeFiles, ['Band/Record/01. Song.m4a'])
    assert.deepEqual(await call('', { ids }), { status: 202, queued: 0 })
    assert.equal((await call()).groups.find((g) => g.id === 'Band/Record').queued, true)
  } finally {
    await new Promise((r) => server.close(r))
  }
})
