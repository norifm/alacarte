import test from 'node:test'
import assert from 'node:assert/strict'

import { groupJobs, groupName, unresolved } from '../src/lib/jobs.ts'

const now = 1_000_000_000_000
const job = (id, extra = {}) => ({ id, kind: 'album', status: 'failed', albumId: id, createdAt: now - 1000, updatedAt: now - 500, ...extra })
const ids = (groups) => groups.map((g) => g.jobs.map((j) => j.id))

test('tracks of one album are one entry, where the first of them stood', () => {
  const song = (id, albumId) => job(id, { kind: 'song', songId: id, albumId })
  assert.deepEqual(ids(groupJobs([song('1', 'a'), song('2', 'b'), song('3', 'a'), job('4', { albumId: 'a' })])), [['1', '3', '4'], ['2']])
  const playlist = (id, extra) => job(id, { kind: 'playlist', albumId: '', ...extra })
  assert.equal(groupJobs([playlist('1', { playlistId: 'p' }), playlist('2', { libraryPlaylistId: 'l' })]).length, 2)
})

test('several tracks go by their album, one by its own name', () => {
  const song = (id) => job(id, { kind: 'song', songId: id, albumId: 'a', albumTitle: `Song ${id}`, albumName: 'Record' })
  assert.deepEqual(groupJobs([song('1'), song('2')]).map(groupName), ['Record'])
  assert.deepEqual(groupJobs([song('1')]).map(groupName), ['Song 1'])
  assert.deepEqual(groupJobs([job('1', { albumTitle: 'Album' }), job('1', { albumTitle: 'Album' })]).map(groupName), ['Album'])
})

test('only failures that another try can help are offered again', () => {
  assert.deepEqual(
    ids(
      unresolved(
        [
          job('failed'),
          job('partial', { status: 'done', partial: true }),
          job('fine', { status: 'done' }),
          job('cancelled', { cancelled: true }),
          job('unreleased', { unavailable: true }),
          job('octo', { forOcto: true }),
          job('upgrade', { kind: 'upgrade' }),
          job('long-ago', { updatedAt: now - 4 * 24 * 60 * 60 * 1000 }),
        ],
        now,
      ),
    ),
    [['failed'], ['partial']],
  )
})

test('one that was tried again since is settled', () => {
  const old = job('old', { albumId: 'a', createdAt: now - 5000 })
  for (const status of ['queued', 'running', 'done']) assert.deepEqual(unresolved([job('new', { albumId: 'a', status }), old], now), [])
  assert.deepEqual(ids(unresolved([old, job('new', { albumId: 'a' })], now)), [['new']])
})
