import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

// #60: the wrapper keeps its ports open but drops every decrypt connection
// until it is replaced. A flag file stands for the broken FairPlay session;
// the fake supervisor clears it on /restart.
const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-recovery-'))
const at = (name) => path.join(tmp, name)
const track = (name, title) =>
  execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'alac',
    ...(title ? ['-metadata', `title=${title}`] : []), at(name),
  ])
track('one.m4a', 'One')
track('two.m4a', 'Two')
track('cut.m4a', null)

await fsp.mkdir(at('bin'))
const script = (name, body) => fs.writeFileSync(at(`bin/${name}`), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
script('MP4Box', 'echo "MP4Box - GPAC version 2.2"')
// Like amdp: files that exist are skipped, lyrics fail first, and the error
// shares its line with the progress bar.
script(
  'apple-music-dl',
  `echo run >> "${at('runs')}"
d="Artist/Record"; mkdir -p "$d"
[ -e "$d/01. One.m4a" ] || { echo one >> "${at('fetched')}"; cp "${at('one.m4a')}" "$d/01. One.m4a"; }
if [ -e "${at('broken')}" ]; then
  cp "${at('cut.m4a')}" "$d/02. Two.m4a"
  echo "failed to get lyrics"
  printf '\\rDecrypting...   3%% (1/40 MB) %s\\n' "$(cat "${at('broken')}")"
  echo "=======  [✔ ] Completed: 1/2  |  [⚠ ] Warnings: 0  |  [✖ ] Errors: 1  ======="
  exit 1
fi
[ -e "$d/02. Two.m4a" ] || cp "${at('two.m4a')}" "$d/02. Two.m4a"
echo "=======  [✔ ] Completed: 2/2  |  [⚠ ] Warnings: 0  |  [✖ ] Errors: 0  ======="`,
)
process.env.PATH = `${at('bin')}:${process.env.PATH}`

let restarts = 0
let restartHelps = true
const supervisor = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/restart') {
    restarts++
    if (restartHelps) fs.rmSync(at('broken'), { force: true })
  }
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end('{"ok":true}')
})
await new Promise((r) => supervisor.listen(0, '127.0.0.1', r))
const wrapper = net.createServer((c) => c.destroy())
await new Promise((r) => wrapper.listen(0, '127.0.0.1', r))
const port = String(wrapper.address().port)

process.env.AMDL_CONFIG_DIR = at('config')
process.env.AMDL_MUSIC_PATH = at('music')
await fsp.mkdir(at('music'))
process.env.AMDL_SECRET_KEY = crypto.randomBytes(32).toString('hex')
process.env.AMDL_WRAPPER_HOST = '127.0.0.1'
process.env.AMDL_WRAPPER_DECRYPT_PORT = port
process.env.AMDL_WRAPPER_M3U8_PORT = port
process.env.AMDL_WRAPPER_ACCOUNT_PORT = port
process.env.AMDL_WRAPPER_SUPERVISOR_PORT = String(supervisor.address().port)
delete process.env.AMDL_WRAPPER_RESTART_COOLDOWN_MS

const { ensureConfigDir } = await import('../lib/settingsStore.mjs')
const { loadSecretsAtBoot } = await import('../lib/secretKey.mjs')
await ensureConfigDir(at('config'))
loadSecretsAtBoot(at('config'))
const { getJob, listHistory, __test__ } = await import('../lib/queue.mjs')
const { readAudioMetaTags } = await import('../lib/audioTags.mjs')
const { state, tickQueue } = __test__

const realNow = Date.now
let offset = 0
Date.now = () => realNow() + offset

test.after(async () => {
  Date.now = realNow
  supervisor.close()
  wrapper.close()
  await fsp.rm(tmp, { recursive: true, force: true })
})

const lines = (name) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), 'utf8').trim().split('\n').length : 0)

async function runAlbum(broken) {
  for (const f of ['runs', 'fetched', 'broken']) await fsp.rm(at(f), { force: true })
  await fsp.rm(at('music/Artist'), { recursive: true, force: true })
  if (broken) await fsp.writeFile(at('broken'), broken)
  restarts = 0
  const id = crypto.randomUUID()
  state.jobs.set(id, {
    id, kind: 'album', status: 'queued', progress: 0, albumId: '1', albumTitle: 'Record', artist: 'Artist',
    storefront: 'us', quality: 'alac', createdAt: Date.now(), stats: { total: 2, done: 0, failed: 0 },
  })
  state.queue.push(id)
  await tickQueue()
  const deadline = realNow() + 20_000
  while (state.active.size > 0) {
    if (realNow() > deadline) throw new Error('job did not finish')
    await new Promise((r) => setTimeout(r, 20))
  }
  return getJob(id)
}

const EOF = 'Failed to run v2: decryptFragment: EOF'

test('a wrapper that stopped decrypting is restarted and the download finishes', async () => {
  const job = await runAlbum(EOF)
  assert.equal(job.status, 'done', job.error)
  assert.equal(job.message, 'Imported 2 tracks')
  assert.equal(restarts, 1)
  assert.equal(lines('runs'), 2)
  assert.equal(lines('fetched'), 1, 'tracks that were already done are kept')
  const { title } = await readAudioMetaTags(at('music/Artist/Record/02. Two.m4a'))
  assert.equal(title, 'Two', 'the cut-off file of the failed run is not imported')
  assert.equal(listHistory()[0].partial, false)
})

test('within the cooldown the wrapper is left alone and the job is marked partial', async () => {
  const job = await runAlbum(EOF)
  assert.equal(restarts, 0)
  assert.equal(lines('runs'), 1)
  assert.equal(job.status, 'done')
  assert.match(job.message, /1 failed \(Failed to run v2: decryptFragment: EOF\)$/)
  assert.equal(listHistory()[0].partial, true)
})

test('a restart that does not help is not repeated for the same download', async () => {
  offset += 11 * 60_000
  restartHelps = false
  await runAlbum(EOF)
  restartHelps = true
  assert.equal(restarts, 1)
  assert.equal(lines('runs'), 2)
})

test('errors that are not about the wrapper do not restart it', async () => {
  for (const error of [
    'Failed to run v2: Get "https://aod.itunes.apple.com/x": dial tcp: lookup aod.itunes.apple.com: no such host',
    'Failed to run v2: decryptFragment: no senc box in traf',
    'Failed to dl aac-lc: EOF',
  ]) {
    offset += 11 * 60_000
    await runAlbum(error)
    assert.equal(restarts, 0, error)
    assert.equal(lines('runs'), 1, error)
  }
})
