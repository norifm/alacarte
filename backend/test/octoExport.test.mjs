import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alacarte-octo-'))
test.after(() => fs.rm(root, { recursive: true, force: true }))
const library = path.join(root, 'music')
const output = path.join(root, 'handoff')
await fs.mkdir(library)
await fs.mkdir(output)
process.env.AMDL_MUSIC_PATH = library
process.env.AMDL_OCTO_PATH = output
const { exportForOcto, sweepOctoExports } = await import('../lib/octoExport.mjs')

test('a consumer can modify and delete its own copy without touching the original', async () => {
  const source = path.join(library, 'track.flac')
  await fs.writeFile(source, 'original')
  const [first, second] = await Promise.all([exportForOcto(source), exportForOcto(source)])
  assert.notEqual(first, second)
  assert.equal(path.extname(first), '.flac')
  await fs.writeFile(path.join(output, first), 'retagged')
  await fs.unlink(path.join(output, first))
  assert.equal(await fs.readFile(source, 'utf8'), 'original')
  assert.equal(await fs.readFile(path.join(output, second), 'utf8'), 'original')
  await fs.writeFile(path.join(output, 'unrelated.flac'), 'keep')
  await sweepOctoExports(-1)
  assert.deepEqual(await fs.readdir(output), ['unrelated.flac'])
})

test('missing or overlapping mounts fail without exporting into the library', async () => {
  await fs.rename(output, output + '-old')
  const source = path.join(library, 'track.flac')
  await assert.rejects(exportForOcto(source), { code: 'ENOENT' })
  await fs.symlink(library, output)
  await assert.rejects(exportForOcto(source), /separate/)
  assert.deepEqual(await fs.readdir(library), ['track.flac'])
})
