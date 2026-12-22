import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import express from 'express'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import zlib from 'node:zlib'

const tmpConfig = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-lib-etag-cfg-'))
const tmpMusic = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-lib-etag-music-'))
process.env.AMDL_CONFIG_DIR = tmpConfig
process.env.AMDL_MUSIC_PATH = tmpMusic
process.env.AMDL_SECRET_KEY = crypto.randomBytes(32).toString('hex')
process.env.AMDL_ARTIST_RESOLVE_INTERVAL_MS = '60000'

for (let i = 0; i < 30; i++) {
  const dir = path.join(tmpMusic, `Artist ${i}`, `Album ${i}`)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, '01. Track.flac'), 'x')
}

const { ensureConfigDir } = await import('../lib/settingsStore.mjs')
const { loadSecretsAtBoot } = await import('../lib/secretKey.mjs')
await ensureConfigDir(tmpConfig)
loadSecretsAtBoot(tmpConfig)
const { invalidateLibraryCache } = await import('../lib/libraryIndex.mjs')
const { libraryRouter } = await import('../routes/library.mjs')

function rawGet(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: reqPath, headers }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () =>
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
      )
    })
    req.on('error', reject)
  })
}

test('GET /api/library returns pre-compressed response with ETag and 304 on If-None-Match', async () => {
  const app = express()
  app.use('/api/library', libraryRouter)
  const server = http.createServer(app)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  try {
    const first = await rawGet(port, '/api/library', { 'Accept-Encoding': 'br, gzip' })
    assert.equal(first.status, 200)
    assert.equal(first.headers['content-encoding'], 'br')
    assert.ok(first.headers.etag)
    const decoded = JSON.parse(zlib.brotliDecompressSync(first.body).toString('utf8'))
    assert.equal(decoded.albums.length, 30)

    const notModified = await rawGet(port, '/api/library', {
      'Accept-Encoding': 'br, gzip',
      'If-None-Match': first.headers.etag,
    })
    assert.equal(notModified.status, 304)
    assert.equal(notModified.body.length, 0)

    // Adding a new album + invalidating cache yields a new ETag and 200.
    const extraDir = path.join(tmpMusic, 'New Artist', 'New Album')
    fs.mkdirSync(extraDir, { recursive: true })
    fs.writeFileSync(path.join(extraDir, '01. Song.flac'), 'x')
    invalidateLibraryCache()

    const updated = await rawGet(port, '/api/library', {
      'Accept-Encoding': 'gzip',
      'If-None-Match': first.headers.etag,
    })
    assert.equal(updated.status, 200)
    assert.equal(updated.headers['content-encoding'], 'gzip')
    assert.notEqual(updated.headers.etag, first.headers.etag)
    const updatedJson = JSON.parse(zlib.gunzipSync(updated.body).toString('utf8'))
    assert.equal(updatedJson.albums.length, 31)
  } finally {
    await new Promise((r) => server.close(r))
  }
})
