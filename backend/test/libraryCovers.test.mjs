import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import express from 'express'

const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-covers-'))
const music = path.join(tmp, 'music')
process.env.AMDL_MUSIC_PATH = music
process.env.AMDL_CONFIG_DIR = path.join(tmp, 'config')
await fsp.mkdir(process.env.AMDL_CONFIG_DIR, { recursive: true })

const { libraryRouter } = await import('../routes/library.mjs')
const app = express().use('/api/library', libraryRouter)
const server = app.listen(0)
const base = `http://127.0.0.1:${server.address().port}/api/library/cover`
test.after(async () => {
  server.close()
  await fsp.rm(tmp, { recursive: true, force: true })
})

const get = (rel, extra = '', init) => fetch(`${base}?path=${encodeURIComponent(rel)}${extra}`, init)
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args])
const hasFfmpeg = (() => {
  try {
    ffmpeg('-version')
    return true
  } catch {
    return false
  }
})()

test('covers outside the library are refused', async () => {
  await fsp.mkdir(music, { recursive: true })
  await fsp.writeFile(path.join(tmp, 'cover.jpg'), 'x')
  assert.equal((await get('../')).status, 400)
  assert.equal((await get('..')).status, 400)
  assert.equal((await get('')).status, 400)
  assert.equal((await get('Artist/Gone')).status, 404)
  assert.equal((await get('Artist/Gone', '&size=5000')).status, 400)
})

test('a cover comes from the folder, else from inside a track', { skip: !hasFfmpeg }, async () => {
  const dir = (name) => path.join(music, 'Artist', name)
  for (const d of ['Folder', 'Inside/Disc 1', 'Bare']) await fsp.mkdir(dir(d), { recursive: true })
  ffmpeg('-f', 'lavfi', '-i', 'color=red:s=640x480', '-frames:v', '1', path.join(dir('Folder'), 'cover.jpg'))
  ffmpeg('-f', 'lavfi', '-i', 'anullsrc', '-t', '0.1', path.join(dir('Bare'), '01.flac'))
  ffmpeg(
    '-i', path.join(dir('Bare'), '01.flac'), '-i', path.join(dir('Folder'), 'cover.jpg'),
    '-map', '0', '-map', '1', '-c:a', 'copy', '-disposition:v', 'attached_pic', path.join(dir('Inside/Disc 1'), '01.flac'),
  )
  for (const rel of ['Artist/Folder', 'Artist/Inside', 'Artist/Inside/Disc 1/01.flac']) {
    const res = await get(rel, '&size=300')
    assert.equal(res.status, 200, rel)
    assert.equal(res.headers.get('content-type'), 'image/jpeg')
    const data = Buffer.from(await res.arrayBuffer())
    assert.equal(data.readUInt16BE(0), 0xffd8)
    const again = await get(rel, '&size=300', { headers: { 'If-None-Match': res.headers.get('etag'), 'Cache-Control': 'max-age=0' } })
    assert.equal(again.status, 304, rel)
  }
  assert.equal((await get('Artist/Bare')).status, 404)
  assert.equal((await get('Artist/Bare')).status, 404)
  assert.equal((await get('Artist/Folder/cover.jpg')).status, 404)
})
