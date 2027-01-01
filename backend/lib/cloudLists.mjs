import { createHash, randomUUID } from 'node:crypto'
import { setImmediate as nextTurn, setTimeout as sleep } from 'node:timers/promises'

import { getAppleCooldownMs } from './appleApi.mjs'
import { runInLane } from './appleGateway.mjs'
import { LIBRARY_PAGE_SIZE, fetchLibraryIds, fetchLibraryPage } from './appleLibraryApi.mjs'
import { dropWaitingMatches, fillMatches, findMatches } from './cloudMatches.mjs'
import { getDb, inTransaction } from './db.mjs'
import { emitEvent } from './eventBus.mjs'

// The connected account's Apple Music library, kept whole so it can be sorted here. Apple hands
// out 100 items in about two seconds, and every order would be another round of those.
//  - A list is read once in Apple's own order, kept in library.db, and served from memory.
//  - While it is being read, its pages are given out as they come. An order that needs the rest is
//    answered by Apple, if it has that order, or waits for the end, whichever is first.
//  - Songs come without the date they were added, so that order is read from Apple as well, the
//    first time someone wants it. Until then its pages are Apple's.
//  - Later a list is given as it is and compared with Apple behind the answer.
//  - Every answer names the list it was cut from. A next page asked for with the name of another
//    list starts from the top again, so two lists or orders are never mixed.

const FRESH_MS = 5 * 60 * 1000
// Renamed or re-tagged items don't show in the comparison, so once a day everything is read again.
const REREAD_MS = 24 * 60 * 60 * 1000
const RETRY_MS = 60 * 1000
const IDLE_MS = 30 * 60 * 1000
const PAGE_TRIES = 3
// An answer that takes longer is given up with "not yet", before a proxy cuts the connection.
const MAX_WAIT_MS = 20_000

// Only the connected account is kept: { key, slots: Map<kind, { done, build, checking, adding, retryAt }> }
let current = null
let idleTimer = null

// The token decides whose library it is; storefront and language what Apple says about it.
export function accountKey({ mediaUserToken, storefront, language }) {
  const token = createHash('sha256').update(mediaUserToken).digest('hex')
  return `${token}|${storefront}|${language}`
}

function open(account) {
  const key = accountKey(account)
  if (current?.key !== key) {
    current = { key, slots: new Map() }
    dropWaitingMatches()
    forget(key)
  }
  clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    for (const [kind, slot] of current?.slots ?? []) if (!slot.build && !slot.checking && !slot.adding) current.slots.delete(kind)
  }, IDLE_MS)
  idleTimer.unref()
  return current
}

async function slotOf(account, kind) {
  const owner = open(account)
  let slot = owner.slots.get(kind)
  if (!slot) {
    slot = { kind, account, owner, done: null, build: null, checking: null, adding: null, retryAt: 0 }
    slot.opening = readStored(owner.key, kind).then((list) => {
      slot.done = list
    })
    owner.slots.set(kind, slot)
  }
  await slot.opening
  return slot
}

// Signed out, or signed in as someone else.
export function dropCloudLists() {
  current = null
  dropWaitingMatches()
  forget('')
}

// Deletes every stored list and playlist but those of `key`, and pages a restart left without a list.
function forget(key) {
  quietly(() =>
    inTransaction((db) => {
      db.prepare('DELETE FROM cloud_lists WHERE account <> ?').run(key)
      db.prepare('DELETE FROM cloud_playlists WHERE account <> ?').run(key)
      db.exec('DELETE FROM cloud_list_pages WHERE version NOT IN (SELECT version FROM cloud_lists)')
    }),
  )
}

// Storing only makes the next start faster, so a failure is no reason to fail the request.
function quietly(fn) {
  try {
    return fn()
  } catch (err) {
    console.warn(`[cloud-library] library.db: ${err.message}`)
    return null
  }
}

async function readStored(key, kind) {
  const row = quietly(() => getDb().prepare('SELECT * FROM cloud_lists WHERE account = ? AND kind = ?').get(key, kind))
  if (!row) return null
  const items = []
  for (let page = 0; ; page += 1) {
    const stored = quietly(() =>
      getDb().prepare('SELECT items FROM cloud_list_pages WHERE version = ? AND page = ?').get(row.version, page),
    )
    if (!stored) break
    items.push(...JSON.parse(stored.items))
    if (page % 20 === 19) await nextTurn()
  }
  const added = quietly(() =>
    getDb().prepare('SELECT items FROM cloud_list_pages WHERE version = ? AND page = ?').get(row.version, ADDED_PAGE),
  )
  return {
    added: added ? JSON.parse(added.items) : null,
    version: row.version,
    hash: row.hash,
    total: row.total,
    loadedAt: row.loaded_at,
    checkedAt: row.checked_at,
    items,
    orders: new Map(),
  }
}

// Where the order of the songs by date is stored, next to the pages of the list.
const ADDED_PAGE = -1

const storePage = (version, page, items) =>
  quietly(() =>
    getDb()
      .prepare('INSERT OR REPLACE INTO cloud_list_pages (version, page, items) VALUES (?, ?, ?)')
      .run(version, page, JSON.stringify(items)),
  )

const dropPages = (version) =>
  quietly(() => getDb().prepare('DELETE FROM cloud_list_pages WHERE version = ?').run(version))

const storeList = ({ owner, kind }, list) =>
  quietly(() =>
    getDb()
      .prepare(
        'INSERT OR REPLACE INTO cloud_lists (account, kind, version, hash, total, loaded_at, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(owner.key, kind, list.version, list.hash, list.total, list.loadedAt, list.checkedAt),
  )

// ---- reading the list from Apple

function startBuild(slot) {
  const build = {
    version: randomUUID(),
    items: [],
    total: null,
    list: null, // set once everything is here
    error: null,
    waiting: 0,
    step: Promise.withResolvers(),
  }
  const moved = () => {
    const { resolve } = build.step
    build.step = Promise.withResolvers()
    resolve()
  }
  slot.build = build
  // Not before whoever asked is waiting, which is what puts the first page in the fast lane.
  Promise.resolve()
    .then(() => readAll(slot, build, moved))
    .catch((err) => {
      build.error = err
      slot.retryAt = Date.now() + RETRY_MS
      dropPages(build.version)
      if (slot.done) console.warn(`[cloud-library] refreshing ${slot.kind} failed: ${err.message}`)
    })
    .finally(() => {
      slot.build = null
      moved()
    })
  return build
}

// Covers of uploaded music have a signed address, another one every time.
const withoutSignature = (key, value) => (key === 'artworkTemplate' && value ? value.replace(/\?X-Amz-.*/, '') : value)

async function readAll(slot, build, moved) {
  const { kind, account, owner } = slot
  const hash = createHash('sha256')
  const seen = new Set()
  for (let offset = 0, page = 0; ; page += 1) {
    const got = await readPage(kind, account, offset, build)
    if (owner !== current) throw new Error('the account changed')
    offset += got.items.length
    // An item added meanwhile moves the rest along, and the last one of a page comes twice.
    const items = got.items.filter(({ libraryId }) => !seen.has(libraryId) && seen.add(libraryId))
    hash.update(JSON.stringify(items, withoutSignature))
    storePage(build.version, page, items)
    build.items.push(...items)
    build.total = got.total
    if (!got.next || !got.items.length || (got.total !== null && offset >= got.total)) break
    moved()
    await nextTurn() // lets those who have what they need stop waiting
  }
  const now = Date.now()
  const old = slot.done
  const list = {
    added: null,
    version: build.version,
    hash: hash.digest('hex'),
    total: build.total,
    loadedAt: now,
    checkedAt: now,
    items: build.items,
    orders: new Map(),
  }
  if (old?.hash === list.hash) {
    // Nothing changed, so it goes on under its old name.
    Object.assign(old, { total: list.total, loadedAt: now, checkedAt: now, items: list.items })
    quietly(() =>
      inTransaction((db) => {
        db.prepare('DELETE FROM cloud_list_pages WHERE version = ? AND page <> ?').run(old.version, ADDED_PAGE)
        db.prepare('UPDATE cloud_list_pages SET version = ? WHERE version = ?').run(old.version, build.version)
      }),
    )
    storeList(slot, old)
  } else {
    storeList(slot, list)
    if (old) dropPages(old.version)
    slot.done = list
    if (old) emitEvent('cloud-library.updated', { kind, list: list.version })
    if (old?.added) readAdded(slot, list)
  }
  build.list = slot.done
}

// One page at a time, so half of the gateway stays free, and behind everything else
// unless someone is waiting for it.
const readPage = (kind, account, offset, build) =>
  persistent(offset, () =>
    runInLane(build.waiting ? 'interactive' : 'background', () =>
      fetchLibraryPage(kind, { ...account, offset, limit: LIBRARY_PAGE_SIZE }),
    ),
  )

async function persistent(offset, read) {
  for (let tries = 1; ; tries += 1) {
    try {
      return await read()
    } catch (err) {
      const final = err.code === 'MEDIA_USER_TOKEN_REJECTED' || getAppleCooldownMs() > 0
      // The first page is someone's answer, and they can see the error and ask again.
      if (!offset || final || tries === PAGE_TRIES) throw err
      await sleep(tries * 2000)
    }
  }
}

// Reads the order songs were added in: `added` has a number per item, the newest the highest.
function readAdded(slot, list) {
  if (slot.adding || Date.now() < slot.retryAt) return
  const { kind, account } = slot
  const read = async () => {
    const at = new Map(list.items.map((item, i) => [item.libraryId, i]))
    const added = Array(list.items.length).fill(0)
    let rank = list.items.length
    for (let offset = 0; ; ) {
      const page = await persistent(offset, () => fetchLibraryIds(kind, { ...account, offset, sort: '-dateAdded' }))
      if (slot.done !== list || slot.owner !== current) return
      for (const id of page.ids) {
        if (at.has(id) && !added[at.get(id)]) added[at.get(id)] = rank--
      }
      offset += page.ids.length
      if (!page.next || !page.ids.length) break
    }
    list.added = added
    storePage(list.version, ADDED_PAGE, added)
  }
  slot.adding = runInLane('background', read)
    .catch((err) => {
      slot.retryAt = Date.now() + RETRY_MS
      console.warn(`[cloud-library] reading when ${kind} were added failed: ${err.message}`)
    })
    .finally(() => {
      slot.adding = null
    })
}

// Waits for the build to get somewhere. False when `signal` was first.
async function until(build, ready, signal) {
  const stopped = signal && new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
  build.waiting += 1
  try {
    while (!ready()) {
      if (build.error) throw build.error
      if (signal?.aborted) return false
      await (stopped ? Promise.race([build.step.promise, stopped]) : build.step.promise)
    }
    return true
  } finally {
    build.waiting -= 1
  }
}

// ---- comparing it with Apple later

function revalidate(slot) {
  const { done, build, checking, retryAt } = slot
  const now = Date.now()
  if (build || checking || now < retryAt || now - done.checkedAt < FRESH_MS) return
  slot.checking = runInLane('background', () => compare(slot, done))
    .catch((err) => {
      slot.retryAt = Date.now() + RETRY_MS
      console.warn(`[cloud-library] checking ${slot.kind} failed: ${err.message}`)
    })
    .finally(() => {
      slot.checking = null
    })
}

// Whatever was added is on the first page by date, whatever was removed changes the total.
async function compare(slot, done) {
  const { kind, account } = slot
  if (done.items.length > LIBRARY_PAGE_SIZE && Date.now() - done.loadedAt < REREAD_MS) {
    const newest = await fetchLibraryPage(kind, { ...account, offset: 0, limit: LIBRARY_PAGE_SIZE, sort: '-dateAdded' })
    const have = new Set(done.items.map((item) => item.libraryId))
    if (newest.total === done.total && newest.items.every((item) => have.has(item.libraryId))) {
      done.checkedAt = Date.now()
      if (slot.owner === current) storeList(slot, done)
      return
    }
  }
  if (slot.owner === current && !slot.build) startBuild(slot)
}

// ---- orders

// As Apple sorts names: without a leading article or quote, letters before digits and symbols.
const OPENING = /^[\p{Pi}\p{Pf}"'…¡¿\s]+/u
const ARTICLE = /^(?:the|an?)\s+(?=\S)/i

function collatorFor(language) {
  const options = { numeric: true, sensitivity: 'base' }
  try {
    return new Intl.Collator(language, options)
  } catch {
    return new Intl.Collator('en-US', options) // not a language tag
  }
}

function nameRanks(items, field, language) {
  const collator = collatorFor(language)
  const names = items.map((item, at) => {
    const name = String(item[field] || '').trim()
    const text = name.replace(OPENING, '').replace(ARTICLE, '') || name
    return { at, text, late: /^\p{L}/u.test(text) ? 0 : 1 }
  })
  const compare = (a, b) => a.late - b.late || collator.compare(a.text, b.text)
  names.sort(compare)
  const ranks = new Uint32Array(items.length)
  names.forEach((name, i) => {
    ranks[name.at] = i && !compare(names[i - 1], name) ? ranks[names[i - 1].at] : i + 1
  })
  return ranks
}

// 0 stands for an item without a date, which goes last both ways.
const dateRanks = (items) => Float64Array.from(items, (item) => Date.parse(item.dateAdded) || 0)

const ORDERS = {
  added: { apple: 'dateAdded' },
  title: { apple: 'name' },
  // Apple takes artistName without a word and answers in its usual order.
  artist: { apple: null },
}

export const isCloudOrder = (kind, { key, dir }) =>
  Object.hasOwn(ORDERS, key) && !(kind === 'playlists' && key === 'artist') && (dir === 'up' || dir === 'down')

// Positions in `list.items`, in the chosen order. Equal ones go by title, then as Apple has them.
function orderOf(list, { key, dir }, language) {
  const kept = (name, make) => {
    if (!list.orders.has(name)) list.orders.set(name, make())
    return list.orders.get(name)
  }
  return kept(`${key}:${dir}`, () => {
    const titles = kept('title', () => nameRanks(list.items, 'name', language))
    const ranks =
      key === 'title'
        ? titles
        : key === 'artist'
          ? nameRanks(list.items, 'artistName', language)
          : list.added || dateRanks(list.items)
    const turn = dir === 'down' ? -1 : 1
    return Uint32Array.from(list.items.keys()).sort((a, b) => {
      if (!ranks[a] !== !ranks[b]) return ranks[a] ? -1 : 1
      return turn * (ranks[a] - ranks[b]) || titles[a] - titles[b] || a - b
    })
  })
}

// ---- answers

const inDateOrder = (kind, sort) => kind === 'songs' && sort?.key === 'added'

// Apple's own page of an order. These have to follow each other, so the list kept here only
// takes over from the top.
async function cutByApple({ kind, account }, version, { offset, limit, sort, from }) {
  const name = `apple:${version}`
  const start = from === name ? offset : 0
  const page = await fetchLibraryPage(kind, {
    ...account,
    offset: start,
    limit,
    sort: `${sort.dir === 'down' ? '-' : ''}${ORDERS[sort.key].apple}`,
  })
  const next = page.next ? start + page.items.length : null
  return { items: page.items, offset: start, next, total: page.total, list: name }
}

function cut(slot, list, { offset, limit, sort, from }) {
  const start = from && from !== list.version ? 0 : offset
  const end = offset + limit
  const items = sort
    ? Array.from(orderOf(list, sort, slot.account.language).subarray(start, end), (at) => list.items[at])
    : list.items.slice(start, end)
  return {
    items,
    offset: start,
    next: end < list.items.length ? end : null,
    total: list.items.length,
    list: list.version,
  }
}

const notYet = (build) => ({ pending: true, loaded: build.items.length, total: build.total, list: build.version })

// A list that is still on its way.
async function cutBuild(slot, build, query) {
  const { offset, limit, sort, from } = query
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), MAX_WAIT_MS)
  try {
    if (!sort) {
      const there = await until(build, () => build.list || build.items.length >= offset + limit, stop.signal)
      if (build.list) return cut(slot, build.list, query)
      if (!there) return notYet(build)
      const start = from && from !== build.version ? 0 : offset
      return {
        items: build.items.slice(start, offset + limit),
        offset: start,
        next: offset + limit,
        total: build.total,
        list: build.version,
      }
    }
    const whole = async () =>
      (await until(build, () => build.list, stop.signal)) ? cut(slot, build.list, query) : notYet(build)
    if (inDateOrder(slot.kind, sort)) return await cutByApple(slot, build.version, query)
    const pagesLeft = build.total === null ? Infinity : (build.total - build.items.length) / LIBRARY_PAGE_SIZE
    if (!ORDERS[sort.key].apple || pagesLeft <= 1) return await whole()
    return await Promise.any([whole(), cutByApple(slot, build.version, query)]).catch((err) => {
      throw err.errors?.[0] ?? err
    })
  } finally {
    clearTimeout(timer)
    stop.abort()
  }
}

/**
 * A piece of the library: { items, offset, next, total, list }, or { pending, loaded, total, list }
 * when it is not there yet. `from` is the `list` of the answer this one continues; when that list is
 * gone the items start at 0 (see `offset`) and replace what came before.
 */
export async function readCloudList(account, kind, { refresh = false, ...query }) {
  const slot = await slotOf(account, kind)
  const { build } = slot
  const continues = build && query.from && [build.version, `apple:${build.version}`].includes(query.from)
  let page
  if (!slot.done || refresh || continues) {
    page = await cutBuild(slot, slot.build || startBuild(slot), query)
  } else {
    revalidate(slot)
    if (inDateOrder(kind, query.sort) && !slot.done.added) {
      readAdded(slot, slot.done)
      page = await cutByApple(slot, slot.done.version, query)
    } else {
      page = cut(slot, slot.done, query)
    }
  }
  if (page.items) fillMatches(kind, page.items, account)
  return page
}

// Every item, with its catalog id, as soon as it is there.
export async function* iterateCloudList(account, kind) {
  const slot = await slotOf(account, kind)
  if (slot.done) {
    revalidate(slot)
    await slot.checking
  }
  const build = slot.build || (slot.done ? null : startBuild(slot))
  const list = build ? build.items : slot.done.items
  for (let start = 0; ; start += LIBRARY_PAGE_SIZE) {
    const end = start + LIBRARY_PAGE_SIZE
    if (build) await until(build, () => build.list || build.items.length >= end)
    const items = list.slice(start, end)
    if (!items.length) return
    await findMatches(kind, items, account)
    yield* items
  }
}
