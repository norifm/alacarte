import assert from 'node:assert/strict'
import test from 'node:test'
import { dateParts, pickSort, readSort, shelves, sortItems, writeSort } from '../src/lib/sort.ts'

const fields = {
  released: { kind: 'date', of: (x) => x.date },
  title: { kind: 'text', of: (x) => x.name },
  artist: { kind: 'text', of: (x) => x.artist },
  missing: { kind: 'count', of: (x) => x.missing },
}
const order = (items, key, dir) => sortItems(items, { key, dir }, fields, (x) => x.name)
const names = (items, key, dir) => order(items, key, dir).map((x) => x.name)

test('dates sort by day and the ones without a date come last both ways', () => {
  const items = [
    { name: 'none', date: null },
    { name: 'march', date: '2016-03-01' },
    { name: 'old', date: '1997-05-21' },
    { name: 'broken', date: 'soon' },
    { name: 'may', date: '2016-05-08' },
    { name: 'april', date: '2016-04-30T00:00:00Z' },
    { name: 'empty', date: '' },
    { name: 'zero', date: '0000-00-00' },
  ]
  const undated = ['broken', 'empty', 'none', 'zero']
  assert.deepEqual(names(items, 'released', 'down'), ['may', 'april', 'march', 'old', ...undated])
  assert.deepEqual(names(items, 'released', 'up'), ['old', 'march', 'april', 'may', ...undated])
})

test('a year or a month alone stays within its year, after the days that are known', () => {
  const items = ['2016', '2017-01-01', '2016-12-30', '2016-05', '2015', '2016-05-06'].map((date) => ({ name: date, date }))
  assert.deepEqual(names(items, 'released', 'down'), ['2017-01-01', '2016-12-30', '2016-05-06', '2016-05', '2016', '2015'])
  assert.deepEqual(names(items, 'released', 'up'), ['2015', '2016-05-06', '2016-05', '2016-12-30', '2016', '2017-01-01'])
  assert.deepEqual(dateParts('2016-00-00'), [2016, null, null])
})

test('every starting order gives the same result', () => {
  const dates = ['2016', '2016-05', '2016-05-06', '2016-12-30', '2017', null, '2015-01-01', '2016-01']
  const items = dates.map((date, i) => ({ name: `n${i}`, date }))
  for (const dir of ['up', 'down']) {
    const expected = names(items, 'released', dir)
    for (let turn = 0; turn < items.length; turn++) {
      const moved = [...items.slice(turn), ...items.slice(0, turn)]
      assert.deepEqual(names(moved, 'released', dir), expected)
      assert.deepEqual(names(moved.reverse(), 'released', dir), expected)
    }
  }
})

test('text ignores case and accents and reads numbers as numbers', () => {
  const items = ['Volume 10', 'élan', 'volume 2', 'Zebra', 'Echo', ''].map((name) => ({ name }))
  assert.deepEqual(names(items, 'title', 'up'), ['Echo', 'élan', 'volume 2', 'Volume 10', 'Zebra', ''])
  assert.deepEqual(names(items, 'title', 'down'), ['Zebra', 'Volume 10', 'volume 2', 'élan', 'Echo', ''])
})

test('equal items go by title, then keep the order they came in', () => {
  const items = [
    { id: 1, name: 'B', artist: 'x' },
    { id: 2, name: 'A', artist: 'X' },
    { id: 3, name: 'a', artist: 'x' },
    { id: 4, name: 'C', artist: 'w' },
  ]
  assert.deepEqual(order(items, 'artist', 'up').map((x) => x.id), [4, 2, 3, 1])
  assert.deepEqual(order(items, 'artist', 'down').map((x) => x.id), [2, 3, 1, 4])
})

test('a count of zero is a value, no count is not', () => {
  const items = [{ name: 'none' }, { name: 'zero', missing: 0 }, { name: 'two', missing: 2 }]
  assert.deepEqual(names(items, 'missing', 'down'), ['two', 'zero', 'none'])
  assert.deepEqual(names(items, 'missing', 'up'), ['zero', 'two', 'none'])
})

test('an order the list has no field for leaves it as it is', () => {
  const items = [{ name: 'B' }, { name: 'A' }]
  assert.equal(order(items, 'popular', null), items)
  assert.equal(order(items, 'constructor', 'up'), items)
  order(items, 'title', 'up')
  assert.deepEqual(items.map((x) => x.name), ['B', 'A'])
})

const options = [
  { key: 'popular', label: 'Popular', dir: null },
  { key: 'released', label: 'Released', dir: 'down', kind: 'date' },
  { key: 'title', label: 'Title', dir: 'up' },
]

test('picking an order starts it its own way and picking it again turns it around', () => {
  const [popular, released, title] = options
  let value = pickSort({ key: 'popular', dir: null }, released)
  assert.deepEqual(value, { key: 'released', dir: 'down' })
  value = pickSort(value, released)
  assert.deepEqual(value, { key: 'released', dir: 'up' })
  assert.deepEqual(pickSort(value, released), { key: 'released', dir: 'down' })
  assert.deepEqual(pickSort(value, title), { key: 'title', dir: 'up' })
  assert.deepEqual(pickSort(popular, popular), { key: 'popular', dir: null })
})

test('a saved order is read back, and the default stands in for one that is not known', () => {
  for (const value of [{ key: 'released', dir: 'up' }, { key: 'title', dir: 'down' }, { key: 'popular', dir: null }])
    assert.deepEqual(readSort(writeSort(value), options), value)
  for (const saved of [null, '', 'length:up', 'released', 'released:sideways', ':up', '{"key":"title"}'])
    assert.deepEqual(readSort(saved, options), { key: 'popular', dir: null }, String(saved))
  assert.deepEqual(readSort('popular:up', options), { key: 'popular', dir: null })
})

test('releases go on the shelf of their kind and empty shelves are left out', () => {
  const list = [
    { name: 'OK Computer' },
    { name: 'Burn the Witch - Single', isSingle: true },
    { name: 'Just - Single', isSingle: false },
    { name: 'Creep - EP' },
    { name: 'Drill EP' },
    { name: 'The Deep' },
    { name: 'The Best Of', isCompilation: true },
  ]
  assert.deepEqual(
    shelves(list).map((s) => [s.shelf, s.releases.map((r) => r.name)]),
    [
      ['albums', ['OK Computer', 'The Deep']],
      ['eps', ['Creep - EP', 'Drill EP']],
      ['singles', ['Burn the Witch - Single', 'Just - Single']],
      ['compilations', ['The Best Of']],
    ],
  )
  assert.deepEqual(shelves([list[3]]).map((s) => s.shelf), ['eps'])
})
