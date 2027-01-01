import fsp from 'node:fs/promises'
import path from 'node:path'

import { runInLane } from './appleGateway.mjs'
import { withAppleRetry } from './appleWait.mjs'
import { getDb } from './db.mjs'
import { emitEvent } from './eventBus.mjs'
import { getMusicRoot, scanLibraryOnce } from './libraryIndex.mjs'
import { findUpgradeSource, upgradeGroups } from './libraryUpgrade.mjs'
import { readSettings } from './settingsStore.mjs'

// Finds out which lossy files Apple Music has in lossless, with the lookup an
// upgrade uses, so only those are offered. Answers are kept in library.db and
// count until the file or the storefront changes, or for RESULT_TTL_MS.

const RESULT_TTL_MS = 30 * 24 * 60 * 60 * 1000

// This many files are checked without being asked. More are a lot of requests,
// so those wait for a click.
const AUTO_MAX_FILES = 300
// Files without an answer are not tried again right away.
const AUTO_RETRY_MS = 60 * 60 * 1000

const idle = { running: false, auto: false, checked: 0, total: 0, failed: 0, waitingUntil: null }
let state = { ...idle }
let stopRequested = false
let autoNotBefore = 0

export const upgradeCheckStatus = () => ({ ...state })

function update(patch) {
  state = { ...state, ...patch }
  emitEvent('library.upgrades.check', upgradeCheckStatus())
}

async function signature(rel) {
  const st = await fsp.stat(path.join(getMusicRoot(), rel)).catch(() => null)
  return st ? { mtime: Math.round(st.mtimeMs), size: st.size } : null
}

export async function rememberUpgradeCheck(rel, storefront, available) {
  const sig = await signature(rel)
  if (!sig) return
  getDb()
    .prepare(
      `INSERT INTO upgrade_checks (path, mtime, size, storefront, available, checked_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET mtime = excluded.mtime, size = excluded.size,
         storefront = excluded.storefront, available = excluded.available, checked_at = excluded.checked_at`,
    )
    .run(rel, sig.mtime, sig.size, storefront, available ? 1 : 0, Date.now())
}

// The lossy groups of the library, each with the files that are known to be
// upgradeable and the ones nobody asked Apple about yet.
export async function checkedUpgradeGroups() {
  const storefront = (await readSettings()).storefront || 'us'
  const known = new Map(
    getDb()
      .prepare('SELECT path, mtime, size, available FROM upgrade_checks WHERE storefront = ? AND checked_at > ?')
      .all(storefront, Date.now() - RESULT_TTL_MS)
      .map((row) => [row.path, row]),
  )
  const groups = upgradeGroups(await scanLibraryOnce())
  return Promise.all(
    groups.map(async (group) => {
      const upgradeable = []
      const unchecked = []
      for (const rel of group.files) {
        const row = known.get(rel)
        const sig = row && (await signature(rel))
        if (!sig || sig.mtime !== row.mtime || sig.size !== row.size) unchecked.push(rel)
        else if (row.available) upgradeable.push(rel)
      }
      return { ...group, upgradeable, unchecked }
    }),
  )
}

async function run(files) {
  const settings = await readSettings()
  const storefront = settings.storefront || 'us'
  const shouldStop = () => stopRequested
  const retry = (fn) => withAppleRetry(fn, { shouldStop, onWait: (waitingUntil) => update({ waitingUntil }) })
  for (const rel of files) {
    if (stopRequested) return
    try {
      await findUpgradeSource(path.join(getMusicRoot(), rel), { settings, retry })
      await rememberUpgradeCheck(rel, storefront, true)
    } catch (err) {
      if (stopRequested) return
      if (err.code === 'NOT_AVAILABLE') {
        await rememberUpgradeCheck(rel, storefront, false)
      } else {
        // No answer either way, so the file stays unchecked.
        console.error(`[upgrade check] ${rel}:`, err.message)
        update({ failed: state.failed + 1 })
      }
    }
    update({ checked: state.checked + 1 })
  }
}

// Checks a handful of new lossy files on its own, so the page that lists them
// has the answer ready.
export function autoCheckUpgrades(groups) {
  const files = groups.reduce((n, group) => n + group.unchecked.length, 0)
  if (!files || files > AUTO_MAX_FILES || state.running || Date.now() < autoNotBefore) return
  startUpgradeCheck({ auto: true }).catch((err) => console.error('upgrade check failed:', err.message))
}

// Checks what has no answer yet.
export async function startUpgradeCheck({ auto = false } = {}) {
  if (state.running) return upgradeCheckStatus()
  stopRequested = false
  state = { ...idle, running: true, auto }
  try {
    const groups = await checkedUpgradeGroups()
    const files = groups.flatMap((g) => g.unchecked)
    update({ total: files.length })
    runInLane('batch', () => run(files))
      .catch((err) => console.error('upgrade check failed:', err.message))
      .finally(() => {
        if (state.failed || stopRequested) autoNotBefore = Date.now() + AUTO_RETRY_MS
        update({ running: false, waitingUntil: null })
      })
  } catch (err) {
    autoNotBefore = Date.now() + AUTO_RETRY_MS
    update({ running: false })
    throw err
  }
  return upgradeCheckStatus()
}

export function stopUpgradeCheck() {
  if (state.running) stopRequested = true
  return upgradeCheckStatus()
}
