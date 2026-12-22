import { test } from 'node:test'
import assert from 'node:assert/strict'

import { __test__ } from '../lib/catalogCache.mjs'

const { createLruTtlCache } = __test__

test('caches responses within TTL, isolates mutations, and coalesces concurrent callers', async () => {
  const cache = createLruTtlCache({ max: 2, ttlMs: 5000 })
  let calls = 0
  const fetchObj = async (val) => {
    calls += 1
    await new Promise((r) => setTimeout(r, 15))
    return { val, nested: { count: 1 } }
  }

  const [a, b] = await Promise.all([
    cache.load('k1', () => fetchObj('one')),
    cache.load('k1', () => fetchObj('one')),
  ])
  assert.equal(calls, 1)
  assert.deepEqual(a, b)
  a.nested.count = 999

  const c = await cache.load('k1', () => fetchObj('one'))
  assert.equal(calls, 1)
  assert.equal(c.nested.count, 1)
})

test('evicts least recently used entries and does not cache failures', async () => {
  const cache = createLruTtlCache({ max: 2, ttlMs: 5000 })
  let calls = 0
  await cache.load('a', async () => ({ id: 'a', n: ++calls }))
  await cache.load('b', async () => ({ id: 'b', n: ++calls }))
  // Touch 'a' so 'b' is least recently used.
  await cache.load('a', async () => ({ id: 'a', n: ++calls }))
  assert.equal(calls, 2)

  await cache.load('c', async () => ({ id: 'c', n: ++calls }))
  assert.equal(calls, 3)
  assert.equal(cache.peek('b'), null)
  assert.equal(cache.peek('a')?.id, 'a')

  await assert.rejects(
    cache.load('fail', async () => {
      throw new Error('boom')
    }),
    /boom/,
  )
  assert.equal(cache.peek('fail'), null)
})
