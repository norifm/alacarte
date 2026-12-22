import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import http from 'node:http'
import zlib from 'node:zlib'

import { compressionMiddleware } from '../lib/compression.mjs'

function requestRaw(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, headers }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        }),
      )
    })
    req.on('error', reject)
  })
}

async function withServer(fn) {
  const app = express()
  app.use(compressionMiddleware())
  const bigPayload = {
    albums: Array.from({ length: 200 }, (_, i) => ({
      id: `Artist ${i}/Album ${i}`,
      artistName: `Artist ${i}`,
      albumName: `Album ${i}`,
      trackCount: 12,
    })),
  }
  app.get('/big', (_req, res) => res.json(bigPayload))
  app.get('/small', (_req, res) => res.json({ ok: true }))
  app.get('/sse', (_req, res) => {
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
    })
    res.flushHeaders()
    res.write(`data: ${'x'.repeat(2048)}\n\n`)
    res.end()
  })
  const server = http.createServer(app)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    await fn(server.address().port, bigPayload)
  } finally {
    await new Promise((r) => server.close(r))
  }
}

test('compresses large JSON with brotli and gzip and leaves small and SSE responses uncompressed', async () => {
  await withServer(async (port, bigPayload) => {
    const expectedJson = JSON.stringify(bigPayload)

    const br = await requestRaw(port, '/big', { 'Accept-Encoding': 'gzip, deflate, br' })
    assert.equal(br.headers['content-encoding'], 'br')
    assert.ok(br.body.length < expectedJson.length / 5)
    assert.equal(zlib.brotliDecompressSync(br.body).toString('utf8'), expectedJson)

    const gz = await requestRaw(port, '/big', { 'Accept-Encoding': 'gzip' })
    assert.equal(gz.headers['content-encoding'], 'gzip')
    assert.ok(gz.body.length < expectedJson.length / 5)
    assert.equal(zlib.gunzipSync(gz.body).toString('utf8'), expectedJson)

    const small = await requestRaw(port, '/small', { 'Accept-Encoding': 'br, gzip' })
    assert.equal(small.headers['content-encoding'], undefined)
    assert.deepEqual(JSON.parse(small.body.toString('utf8')), { ok: true })

    const sse = await requestRaw(port, '/sse', { 'Accept-Encoding': 'br, gzip' })
    assert.equal(sse.headers['content-encoding'], undefined)
    assert.ok(sse.body.toString('utf8').startsWith('data: '))
  })
})
