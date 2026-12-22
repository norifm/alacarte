import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

// #64: an outage pauses the queue instead of failing every job in it. The fake
// amdp fails each song with the text in the file `error`, or in `error-<song>`.
const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-interruption-'))
const at = (name) => path.join(tmp, name)
execFileSync('ffmpeg', [
  '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'alac', '-metadata', 'title=Tone', at('tone.m4a'),
])
await fsp.mkdir(at('bin'))
const script = (name, body) => fs.writeFileSync(at(`bin/${name}`), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
script('MP4Box', 'echo "MP4Box - GPAC version 2.2"')
script(
  'apple-music-dl',
  `for a in "$@"; do id="\${a##*i=}"; done
echo "$id" >> "${at('runs')}"
for f in "${at('error')}" "${at('error')}-$id"; do
  if [ -e "$f" ]; then cat "$f"; echo "Completed: 0/1 | Warnings: 0 | Errors: 1"; exit 1; fi
done
mkdir -p "Artist/Record"; cp "${at('tone.m4a')}" "Artist/Record/01. $id.m4a"
echo "Completed: 1/1 | Warnings: 0 | Errors: 0"`,
)
process.env.PATH = `${at('bin')}:${process.env.PATH}`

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
process.env.AMDL_WRAPPER_SUPERVISOR_PORT = '1'

const { ensureConfigDir } = await import('../lib/settingsStore.mjs')
const { loadSecretsAtBoot } = await import('../lib/secretKey.mjs')
await ensureConfigDir(at('config'))
loadSecretsAtBoot(at('config'))
const { getDb } = await import('../lib/db.mjs')
const { failedServiceOf } = await import('../lib/serviceErrors.mjs')
const { getQueueState, initQueue, retryFailedAndResume, setQueuePaused, __test__ } = await import('../lib/queue.mjs')
const { state, persistJob } = __test__

test.after(async () => {
  wrapper.close()
  await fsp.rm(tmp, { recursive: true, force: true })
})

const EOF = 'Failed to run v2: decryptFragment: EOF'
const breakService = (error = EOF) => fs.writeFileSync(at('error'), `${error}\n`)
const repairService = () => fs.rmSync(at('error'), { force: true })
const runs = () => (fs.existsSync(at('runs')) ? fs.readFileSync(at('runs'), 'utf8').trim().split('\n') : [])
const status = (id) => state.jobs.get(id).status

function reset() {
  repairService()
  fs.rmSync(at('runs'), { force: true })
  state.jobs.clear()
  state.queue = []
  state.outage = { service: null, jobIds: [], probing: false }
  state.interruption = null
  state.paused = true
  getDb().exec('DELETE FROM queue_jobs')
}

let clock = 1000
function add(...ids) {
  for (const id of ids) {
    const job = {
      id, kind: 'song', status: 'queued', progress: 0, albumId: '1', songId: id, albumTitle: id, artist: 'Artist',
      storefront: 'us', quality: 'alac', createdAt: clock++, stats: { total: 1, done: 0, failed: 0 },
    }
    state.jobs.set(id, job)
    state.queue.push(id)
    persistJob(job, true)
  }
}

async function settle() {
  const deadline = Date.now() + 30_000
  await new Promise((r) => setTimeout(r, 20))
  while (state.active.size > 0 || (!state.paused && state.queue.length > 0)) {
    if (Date.now() > deadline) throw new Error('the queue did not settle')
    await new Promise((r) => setTimeout(r, 20))
  }
}

test('an outage pauses the queue, survives a restart, and one retry finishes the batch in order', async () => {
  reset()
  add('ok', 'a', 'b', 'c', 'd', 'e')
  for (const id of ['a', 'b', 'c', 'd', 'e']) fs.writeFileSync(at(`error-${id}`), `${EOF}\n`)
  setQueuePaused(false)
  await settle()
  for (const id of ['a', 'b', 'c', 'd', 'e']) fs.rmSync(at(`error-${id}`))

  assert.deepEqual(runs(), ['ok', 'a', 'b', 'c'])
  assert.deepEqual(state.queue, ['d', 'e'])
  const { paused, interruption } = getQueueState()
  assert.equal(paused, true)
  assert.equal(interruption.service, 'wrapper')
  assert.equal(interruption.failed, 3)
  assert.match(interruption.error, /decryptFragment: EOF/)

  state.jobs.clear()
  state.queue = []
  state.paused = false
  state.interruption = null
  await initQueue()
  assert.deepEqual(state.queue, ['d', 'e'])
  assert.equal(getQueueState().interruption.failed, 3)

  assert.equal(retryFailedAndResume().retried, 3)
  assert.equal(getQueueState().interruption, null)
  await settle()
  assert.deepEqual(runs(), ['ok', 'a', 'b', 'c', 'a', 'b', 'c', 'd', 'e'])
  assert.ok(['a', 'b', 'c', 'd', 'e'].every((id) => status(id) === 'done'))
  assert.equal(state.jobs.size, 6, 'retries reuse their job')
})

test('while the service is still down, resuming costs one job and keeps the rest', async () => {
  reset()
  add('a', 'b', 'c', 'd', 'e')
  breakService()
  setQueuePaused(false)
  await settle()

  retryFailedAndResume()
  await settle()
  assert.equal(getQueueState().paused, true)
  assert.equal(getQueueState().interruption.failed, 1)
  assert.deepEqual(state.queue, ['b', 'c', 'd', 'e'])

  // Resuming without a retry moves on, and can still be retried later.
  setQueuePaused(false)
  await settle()
  assert.deepEqual(state.queue, ['c', 'd', 'e'])
  assert.equal(getQueueState().interruption.failed, 2)

  repairService()
  retryFailedAndResume()
  await settle()
  assert.equal(getQueueState().paused, false)
  assert.ok(['a', 'b', 'c', 'd', 'e'].every((id) => status(id) === 'done'))
})

test('songs that fail for their own reasons do not pause the queue', async () => {
  reset()
  add('a', 'b', 'c', 'd', 'e', 'f')
  for (const id of ['a', 'b', 'c', 'd']) fs.writeFileSync(at(`error-${id}`), 'Failed to dl aac-lc: not available\n')
  setQueuePaused(false)
  await settle()
  for (const id of ['a', 'b', 'c', 'd']) fs.rmSync(at(`error-${id}`))
  assert.equal(getQueueState().paused, false)
  assert.equal(status('d'), 'failed')
  assert.equal(status('f'), 'done')
})

test('a finished download in between starts the count again', async () => {
  reset()
  add('a', 'b', 'ok', 'c', 'd')
  for (const id of ['a', 'b', 'c', 'd']) fs.writeFileSync(at(`error-${id}`), `${EOF}\n`)
  setQueuePaused(false)
  await settle()
  for (const id of ['a', 'b', 'c', 'd']) fs.rmSync(at(`error-${id}`))
  assert.equal(getQueueState().paused, false)
})

test('a failed song that was queued again by hand is not retried twice', async () => {
  reset()
  add('a', 'b', 'c', 'd')
  breakService()
  setQueuePaused(false)
  await settle()
  add('again')
  state.jobs.get('again').songId = 'a'
  assert.equal(getQueueState().interruption.failed, 2)
  repairService()
  retryFailedAndResume()
  await settle()
  assert.equal(status('a'), 'failed')
  assert.equal(status('again'), 'done')
})

test('a long queue is kept whole in the database when a job finishes', () => {
  reset()
  getDb().exec('BEGIN')
  add(...Array.from({ length: 500 }, (_, i) => `q${i}`))
  getDb().exec('COMMIT')
  const job = state.jobs.get('q0')
  job.status = 'done'
  persistJob(job, true)
  const { n } = getDb().prepare("SELECT COUNT(*) AS n FROM queue_jobs WHERE status = 'queued'").get()
  assert.equal(n, 499)
})

test('service errors are told apart from song errors', () => {
  const of = (message, code) => failedServiceOf(Object.assign(new Error(message), { code }))
  assert.equal(of('wrapper not reachable (decrypt:10020)', 'WRAPPER_DOWN'), 'wrapper')
  assert.equal(of('wrapper stalled (no output for 120s)', 'WRAPPER_STALL'), 'wrapper')
  assert.equal(of('Apple API 429 on /v1/x: cooling down'), 'apple')
  assert.equal(of('amdp exited 1: Failed to run v2: Get "https://aod.itunes.apple.com/x": dial tcp: no such host'), 'apple')
  assert.equal(of('Apple API 404 on /v1/x: not found'), null)
  assert.equal(of('Apple returned no audio for this download'), null)
  assert.equal(of('Not available on Apple Music in this storefront', 'NOT_AVAILABLE'), null)
})
