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

const { encryptSecret, ensureConfigDir, writeSettings } = await import('../lib/settingsStore.mjs')
const { loadSecretsAtBoot } = await import('../lib/secretKey.mjs')
await ensureConfigDir(tmpConfig)
loadSecretsAtBoot(tmpConfig)
const { cloudLibraryRouter } = await import('../routes/cloudLibrary.mjs')

const realFetch = globalThis.fetch
let round = 1
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url))
  if (u.hostname === '127.0.0.1') return realFetch(url, init)
  if (u.href === 'https://music.apple.com/') return new Response('<script src="/assets/index~abc.js"></script>')
  if (u.pathname.startsWith('/assets/index~')) return new Response('x="eyJa.eyJb.sig"')
  const account = new Headers(init.headers).get('Music-User-Token')
  const offset = u.searchParams.get('offset')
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
