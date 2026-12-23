import fsp from 'node:fs/promises'
import path from 'node:path'

import { normalizeIsrc, normalizeUpc, readAudioIdentityTags } from './audioTags.mjs'
import { getDb, getMeta, inTransaction, setMeta } from './db.mjs'
import { audioFormat, groupOf, parseVariantSuffix } from './qualityGroups.mjs'
import { readVersionMarker } from './folderLayout.mjs'
import {
  indexAlbumKey,
  isAlbumKeyVariantMatch,
  isAlbumKeyVariantMatchIndexed,
  makeAlbumMatchKey,
  makeSongMatchKey,
  normalizeForMatchKey,
  sanitizeSegment,
  stripTrailingYear,
} from './libraryMatchKey.mjs'

export { stripTrailingYear }


export const AUDIO_RE = /\.(flac|m4a|mp3|opus|ogg)$/i

const SCAN_TTL_MS = 30_000
// Even with incremental tracking, walk everything periodically so external
// edits (re-tagged files, mtime-preserving moves) are eventually picked up.
// Bump when readAudioIdentityTags learns a new format, so cached rows are
// re-read by one full scan instead of waiting for files to change.
const IDENTITY_TAGS_VERSION = '6'
const FULL_RESCAN_MS =
  Math.max(1, Number(process.env.AMDL_FULL_RESCAN_HOURS) || 24) *
  60 *
  60 *
  1000

let _scanCache = null
let _scanCacheAt = 0
let _scanInFlight = null
let _scanVersion = 0

// Surgical per-directory parsed-row cache kept across incremental scans so
// unchanged directories skip both SQLite file reads and 8,000+ JSON.parse calls.
// Validated via TEMP triggers on library_files and library_dirs so writes to
// unrelated tables (queue_jobs, meta, artist_ids, history) never invalidate
// the cache, while any direct edit to library_files/library_dirs does.
let _memCacheDb = null
let _memCacheRoot = null
let _memCacheLibSeq = -1
const _trackedDbs = new WeakSet()
const _dirParsedRows = new Map() // dirPath -> { mtime, rows: parsedRow[] }
let _lastCleanIndex = null // { db, root, dirCount, artistCount, index }

function ensureLibMutTracker(db) {
  if (_trackedDbs.has(db)) return
  db.exec(`
    CREATE TEMP TABLE IF NOT EXISTS _lib_mut (id INTEGER PRIMARY KEY CHECK (id = 1), seq INTEGER NOT NULL);
    INSERT OR IGNORE INTO temp._lib_mut (id, seq) VALUES (1, 0);
    CREATE TEMP TRIGGER IF NOT EXISTS _lib_files_ai AFTER INSERT ON library_files BEGIN UPDATE temp._lib_mut SET seq = seq + 1 WHERE id = 1; END;
    CREATE TEMP TRIGGER IF NOT EXISTS _lib_files_au AFTER UPDATE ON library_files BEGIN UPDATE temp._lib_mut SET seq = seq + 1 WHERE id = 1; END;
    CREATE TEMP TRIGGER IF NOT EXISTS _lib_files_ad AFTER DELETE ON library_files BEGIN UPDATE temp._lib_mut SET seq = seq + 1 WHERE id = 1; END;
    CREATE TEMP TRIGGER IF NOT EXISTS _lib_dirs_ai AFTER INSERT ON library_dirs BEGIN UPDATE temp._lib_mut SET seq = seq + 1 WHERE id = 1; END;
    CREATE TEMP TRIGGER IF NOT EXISTS _lib_dirs_au AFTER UPDATE ON library_dirs BEGIN UPDATE temp._lib_mut SET seq = seq + 1 WHERE id = 1; END;
    CREATE TEMP TRIGGER IF NOT EXISTS _lib_dirs_ad AFTER DELETE ON library_dirs BEGIN UPDATE temp._lib_mut SET seq = seq + 1 WHERE id = 1; END;
  `)
  _trackedDbs.add(db)
}

function libMutSeq(db) {
  ensureLibMutTracker(db)
  return stmt(db, 'SELECT seq FROM temp._lib_mut WHERE id = 1').get().seq
}

function resetMemCache(db, root) {
  _memCacheDb = db
  _memCacheRoot = root
  _memCacheLibSeq = db ? libMutSeq(db) : -1
  _dirParsedRows.clear()
  _lastCleanIndex = null
}

function ensureMemCache(db, root) {
  if (_memCacheDb !== db || _memCacheRoot !== root || libMutSeq(db) !== _memCacheLibSeq) {
    resetMemCache(db, root)
  }
}

const DIR_STAT_CONCURRENCY = 32
const FILE_TAG_CONCURRENCY = 16
const defaultCollator = new Intl.Collator()
const baseCollator = new Intl.Collator(undefined, { sensitivity: 'base' })

async function mapConcurrent(items, limit, fn) {
  if (!items.length) return []
  const results = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const idx = next++
      if (idx >= items.length) return
      results[idx] = await fn(items[idx], idx)
    }
  })
  await Promise.all(workers)
  return results
}

export function getMusicRoot() {
  return process.env.AMDL_MUSIC_PATH || '/music'
}

async function getCachedIndex() {
  const now = Date.now()
  if (_scanCache && now - _scanCacheAt < SCAN_TTL_MS) return _scanCache
  if (_scanInFlight) return _scanInFlight
  const version = _scanVersion
  const run = scanLibrary()
    .then((result) => {
      if (_scanVersion === version) {
        _scanCache = result
        _scanCacheAt = Date.now()
      }
      return result
    })
    .finally(() => {
      if (_scanInFlight === run) _scanInFlight = null
    })
  _scanInFlight = run
  return run
}

export function invalidateLibraryCache() {
  _scanVersion += 1
  _scanCache = null
  _scanCacheAt = 0
  _scanInFlight = null
}

export async function scanLibraryOnce() {
  return getCachedIndex()
}

function tryGetDb() {
  try {
    return getDb()
  } catch (err) {
    console.error('sqlite unavailable, library scans stay ephemeral:', err.message)
    return null
  }
}

// A fresh index for one import to extend with noteImportedTrack. Nothing else
// gets to see it, so a half-noted album never shows up in the shared ones.
export function scanLibraryForImport() {
  return scanLibrary({ exclusive: true })
}

export async function scanLibrary({ exclusive = false } = {}) {
  const version = _scanVersion
  const db = tryGetDb()
  if (!db) return walkLibrary('ephemeral')
  const lastFull = Number(getMeta('library_last_full_scan') || 0)
  const staleTags = getMeta('identity_tags_version') !== IDENTITY_TAGS_VERSION
  const mode = staleTags || Date.now() - lastFull > FULL_RESCAN_MS ? 'full' : 'incremental'
  const result = await walkLibrary(mode, { exclusive })
  if (mode === 'full') {
    setMeta('library_last_full_scan', String(Date.now()))
    setMeta('identity_tags_version', IDENTITY_TAGS_VERSION)
  }
  if (!exclusive && _scanVersion === version) {
    _scanCache = result
    _scanCacheAt = Date.now()
  }
  return result
}

function emptyIndex() {
  return {
    albums: [],
    singles: [],
    albumKeys: new Set(),
    albumKeysByAlbum: new Map(),
    songKeys: new Set(),
    albumTrackKeys: new Map(),
    singlesSongKeys: new Set(),
    playlistIds: new Set(),
    playlists: [],
    isrcs: new Set(),
    upcs: new Set(),
    songPaths: new Map(),
    songCandidates: new Map(),
    isrcPaths: new Map(),
    // Every audio file by rel path, and the same entries by title and ISRC.
    // findRecording picks from these.
    files: new Map(),
    titleFiles: new Map(),
    isrcFiles: new Map(),
    albumVersionGroups: new Map(),
    // Album folders by rel path, and which folders hold a given UPC or ISRC.
    // findExistingReleaseDir picks from these.
    albumDirs: new Map(),
    upcDirs: new Map(),
    isrcDirs: new Map(),
  }
}

function statSafe(p) {
  return fsp.stat(p).catch(() => null)
}

function addedAtFromStat(st) {
  return Math.round(st?.mtimeMs || st?.ctimeMs || st?.birthtimeMs || 0)
}

function preloadDirs(db) {
  const dirsByPath = new Map()
  const dirsByParent = new Map()
  for (const row of stmt(db, 'SELECT path, mtime, kind, parent FROM library_dirs').all()) {
    dirsByPath.set(row.path, row)
    let list = dirsByParent.get(row.parent)
    if (!list) dirsByParent.set(row.parent, (list = []))
    list.push(row)
  }
  return { dirsByPath, dirsByParent }
}

function preloadCache(db, musicRoot) {
  ensureMemCache(db, musicRoot)
  const { dirsByPath, dirsByParent } = preloadDirs(db)
  // Cold start: one bulk read warms the per-directory parsed-row cache.
  // Warm scans skip SELECT * FROM library_files completely for unchanged dirs.
  let filesByParent = null
  if (_dirParsedRows.size === 0) {
    filesByParent = new Map()
    for (const row of stmt(db, 'SELECT * FROM library_files').all()) {
      let list = filesByParent.get(row.parent)
      if (!list) filesByParent.set(row.parent, (list = []))
      list.push(row)
    }
  }
  return { dirsByPath, dirsByParent, filesByParent }
}

function getParsedRowsForDir(db, preloaded, dirPath, expectedMtime) {
  const mem = _dirParsedRows.get(dirPath)
  if (mem && mem.mtime === expectedMtime) return mem.rows
  const raw =
    preloaded?.filesByParent !== null
      ? preloaded.filesByParent.get(dirPath) || []
      : listFileRowsByParent(db, dirPath)
  const parsed = raw.map(parseFileRow)
  _dirParsedRows.set(dirPath, { mtime: expectedMtime, rows: parsed })
  return parsed
}

function getRawRowsMapForDir(db, preloaded, dirPath) {
  if (preloaded?.filesByParent !== null) {
    const map = new Map()
    for (const r of preloaded.filesByParent.get(dirPath) || []) map.set(r.path, r)
    return map
  }
  return getFileRowsByParent(db, dirPath)
}

// Walks the music library and aggregates the index. Modes:
//  - 'ephemeral': no DB, everything read fresh (legacy behavior)
//  - 'full':      read everything fresh and (re)write the SQLite cache
//  - 'incremental': skip directories whose mtime is unchanged in the cache,
//                   reuse file rows unless mtime/size changed; tags are only
//                   read for new or changed files, keeping tag I/O bounded
async function walkLibrary(mode, { exclusive = false } = {}) {
  const musicRoot = getMusicRoot()
  const db = mode === 'ephemeral' ? null : getDb()
  const useCache = mode === 'incremental'
  const persist = mode !== 'ephemeral'
  if (mode === 'full' && db) resetMemCache(db, musicRoot)
  const preloaded = useCache ? preloadCache(db, musicRoot) : null
  const seqAtStart = db ? libMutSeq(db) : -1
  const writes = {
    upsertDirs: [],
    upsertFiles: [],
    pruneDirs: [], // { parent, seen }
    pruneFiles: [], // { parent, seen }
  }
  const ctx = { db, mode, useCache, persist, preloaded, writes, playlistsDirty: false }

  const playlistsDir = path.join(musicRoot, 'Playlists')
  const [playlistsStat, rootEntries] = await Promise.all([
    statSafe(playlistsDir),
    readDirSafe(musicRoot),
  ])

  const seenArtistDirs = new Set()
  const artistEntries = rootEntries.filter(
    (e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'Playlists',
  )

  const artistStats = await mapConcurrent(artistEntries, DIR_STAT_CONCURRENCY, async (entry) => {
    const artistPath = path.join(musicRoot, entry.name)
    const st = await statSafe(artistPath)
    return { artistName: entry.name, artistPath, artistStat: st }
  })

  const cachedChildChecks = []
  const dirtyArtists = []

  for (const { artistName, artistPath, artistStat } of artistStats) {
    seenArtistDirs.add(artistPath)
    const cachedArtist = useCache ? preloaded.dirsByPath.get(artistPath) || null : null
    if (
      cachedArtist &&
      artistStat &&
      Math.round(artistStat.mtimeMs) === cachedArtist.mtime
    ) {
      for (const child of preloaded.dirsByParent.get(artistPath) || []) {
        cachedChildChecks.push({ child, artistName })
      }
    } else {
      dirtyArtists.push({ artistName, artistPath, artistStat })
    }
  }

  // Stat every child dir of untouched artists concurrently.
  const childStatResults = await mapConcurrent(
    cachedChildChecks,
    DIR_STAT_CONCURRENCY,
    async ({ child, artistName }) => ({
      child,
      artistName,
      childStat: await statSafe(child.path),
    }),
  )
  const cleanChildDirs = []
  const dirtyChildDirs = []
  for (const { child, artistName, childStat } of childStatResults) {
    if (
      childStat?.isDirectory() &&
      Math.round(childStat.mtimeMs) === child.mtime
    ) {
      cleanChildDirs.push({ child, artistName })
    } else {
      dirtyChildDirs.push({
        dirPath: child.path,
        kind: child.kind,
        artistName,
        dirStat: childStat,
      })
    }
  }

  const cachedPlaylistsDir = useCache ? preloaded.dirsByPath.get(playlistsDir) || null : null
  const playlistsClean =
    useCache &&
    ((!playlistsStat?.isDirectory() && !cachedPlaylistsDir) ||
      (playlistsStat?.isDirectory() &&
        cachedPlaylistsDir &&
        Math.round(playlistsStat.mtimeMs) === cachedPlaylistsDir.mtime))

  // Zero-change fast path: when every artist, album, and playlist dir has an
  // identical mtime and no artists vanished, reuse the previous index directly
  // without rebuilding Maps/Sets or re-sorting.
  if (
    useCache &&
    !exclusive &&
    playlistsClean &&
    dirtyArtists.length === 0 &&
    dirtyChildDirs.length === 0 &&
    !hasVanishedArtists(preloaded, db, seenArtistDirs) &&
    _lastCleanIndex &&
    _lastCleanIndex.db === db &&
    _lastCleanIndex.root === musicRoot &&
    _lastCleanIndex.dirCount === cleanChildDirs.length &&
    _lastCleanIndex.artistCount === seenArtistDirs.size
  ) {
    return _lastCleanIndex.index
  }

  const acc = emptyIndex()
  await scanPlaylistsDir(ctx, acc, playlistsDir, playlistsStat)

  const audioDirs = cleanChildDirs.map(({ child, artistName }) => ({
    rows: getParsedRowsForDir(db, preloaded, child.path, child.mtime),
    kind: child.kind,
    artistName,
    dirPath: child.path,
    addedAt: child.mtime,
    dirGroup: null,
  }))

  // Read changed/new artist directories concurrently.
  const dirtyArtistChildren = await mapConcurrent(
    dirtyArtists,
    DIR_STAT_CONCURRENCY,
    async ({ artistName, artistPath, artistStat }) => {
      const children = (await readDirSafe(artistPath)).filter(
        (c) => c.isDirectory() && !c.name.startsWith('.'),
      )
      return { artistName, artistPath, artistStat, children }
    },
  )
  for (const { artistName, artistPath, artistStat, children } of dirtyArtistChildren) {
    const seenChildPaths = new Set()
    for (const child of children) {
      const childPath = path.join(artistPath, child.name)
      const kind = child.name.toLowerCase() === 'singles' ? 'singles' : 'album'
      seenChildPaths.add(childPath)
      dirtyChildDirs.push({ dirPath: childPath, kind, artistName, dirStat: null })
    }
    if (persist) {
      writes.pruneDirs.push({ parent: artistPath, seen: seenChildPaths })
      writes.upsertDirs.push({ dirPath: artistPath, stat: artistStat, kind: 'artist', parent: musicRoot })
    }
  }

  const scanned = await mapConcurrent(
    dirtyChildDirs,
    DIR_STAT_CONCURRENCY,
    ({ dirPath, kind, artistName, dirStat }) => scanAudioDir(dirPath, kind, artistName, ctx, dirStat),
  )
  // Two folders can hold the same album or recording, and one of them wins the
  // lookup maps. Going by path keeps that the same one in every scan, whichever
  // folders happened to be read again.
  for (const dir of scanned) if (dir) audioDirs.push(dir)
  audioDirs.sort((a, b) => (a.dirPath < b.dirPath ? -1 : a.dirPath > b.dirPath ? 1 : 0))
  for (const dir of audioDirs) aggregateAudioDir(dir, acc)

  // Another scan wrote to the tables while this one was walking. Its rows may be
  // newer than what was read here, so this index must not pass as the clean one.
  const overlapped = persist && libMutSeq(db) !== seqAtStart

  if (persist) {
    const vanished = hasVanishedArtists(preloaded, db, seenArtistDirs)
    const hasChanges =
      mode === 'full' ||
      writes.upsertDirs.length > 0 ||
      writes.upsertFiles.length > 0 ||
      writes.pruneDirs.length > 0 ||
      writes.pruneFiles.length > 0 ||
      vanished
    if (hasChanges) {
      inTransaction((tx) => {
        if (mode === 'full') {
          tx.exec('DELETE FROM library_files')
          tx.exec('DELETE FROM library_dirs')
        }
        for (const row of writes.upsertFiles) upsertFileRow(tx, row)
        for (const { parent, seen } of writes.pruneFiles) deleteFileRowsNotIn(tx, parent, seen)
        for (const { parent, seen } of writes.pruneDirs) deleteDirRowsNotIn(tx, parent, seen)
        for (const d of writes.upsertDirs) upsertDirRow(tx, d.dirPath, d.stat, d.kind, d.parent)
        cleanupVanishedArtists(tx, seenArtistDirs)
        // Invariant sweep: every audio row must belong to a tracked directory.
        tx.exec(
          `DELETE FROM library_files WHERE kind IN ('album','single')
           AND parent NOT IN (SELECT path FROM library_dirs)`,
        )
      })
      // Drop any removed directories from the per-dir memory cache.
      if (vanished || writes.pruneDirs.length > 0) {
        const validDirs = new Set(
          stmt(db, 'SELECT path FROM library_dirs').all().map((r) => r.path),
        )
        for (const k of _dirParsedRows.keys()) {
          if (!validDirs.has(k)) _dirParsedRows.delete(k)
        }
      }
    }
  }

  acc.albums.sort((a, b) =>
    defaultCollator.compare(`${a.artistName}\u0000${a.albumName}`, `${b.artistName}\u0000${b.albumName}`),
  )
  acc.singles.sort((a, b) =>
    defaultCollator.compare(`${a.artistName}\u0000${a.songName}`, `${b.artistName}\u0000${b.songName}`),
  )
  acc.playlists.sort((a, b) =>
    baseCollator.compare(`${a.playlistName}\u0000${a.relPath}`, `${b.playlistName}\u0000${b.relPath}`),
  )
  if (persist) {
    const dirCount = stmt(
      db,
      "SELECT COUNT(*) AS n FROM library_dirs WHERE kind IN ('album','singles')",
    ).get().n
    _memCacheDb = db
    _memCacheRoot = musicRoot
    _memCacheLibSeq = libMutSeq(db)
    _lastCleanIndex =
      overlapped || exclusive
        ? null
        : { db, root: musicRoot, dirCount, artistCount: seenArtistDirs.size, index: acc }
  }
  return acc
}

function hasVanishedArtists(preloaded, db, seenArtistDirs) {
  if (preloaded) {
    for (const row of preloaded.dirsByPath.values()) {
      if (row.kind === 'artist' && !seenArtistDirs.has(row.path)) return true
    }
    return false
  }
  const rows = stmt(db, "SELECT path FROM library_dirs WHERE kind = 'artist'").all()
  return rows.some((r) => !seenArtistDirs.has(r.path))
}

async function scanPlaylistsDir(ctx, acc, playlistsDir, prefetchedStat = null) {
  const dirStat = prefetchedStat ?? (await statSafe(playlistsDir))
  if (!dirStat?.isDirectory()) return

  const cachedDir = ctx.useCache ? ctx.preloaded.dirsByPath.get(playlistsDir) || null : null
  if (cachedDir && Math.round(dirStat.mtimeMs) === cachedDir.mtime) {
    for (const row of getParsedRowsForDir(ctx.db, ctx.preloaded, playlistsDir, cachedDir.mtime)) {
      aggregateParsedPlaylistRow(row, acc)
    }
    return
  }

  const entries = await readDirSafe(playlistsDir)
  const existingRows = ctx.useCache
    ? getRawRowsMapForDir(ctx.db, ctx.preloaded, playlistsDir)
    : new Map()
  const seen = new Set()
  const m3uEntries = entries.filter((e) => e.isFile() && /\.m3u8$/i.test(e.name))
  const rows = (
    await mapConcurrent(m3uEntries, FILE_TAG_CONCURRENCY, async (entry) => {
      const absPath = path.join(playlistsDir, entry.name)
      const st = await statSafe(absPath)
      if (!st) return null
      seen.add(absPath)
      const mtime = Math.round(st.mtimeMs)
      const size = Number(st.size)
      let row = existingRows.get(absPath)
      if (!row || row.mtime !== mtime || row.size !== size) {
        const meta = await readPlaylistM3uFileMeta(absPath)
        row = makeFileRow({
          path: absPath,
          parent: playlistsDir,
          mtime,
          size,
          kind: 'playlist',
          meta: { ...meta, addedAt: addedAtFromStat(st) },
        })
        if (ctx.persist) ctx.writes.upsertFiles.push(row)
      }
      return row
    })
  ).filter(Boolean)
  const parsed = rows.map(parseFileRow)
  for (const row of parsed) aggregateParsedPlaylistRow(row, acc)
  if (ctx.persist) {
    _dirParsedRows.set(playlistsDir, { mtime: Math.round(dirStat.mtimeMs), rows: parsed })
    ctx.writes.pruneFiles.push({ parent: playlistsDir, seen })
    ctx.writes.upsertDirs.push({ dirPath: playlistsDir, stat: dirStat, kind: 'playlists', parent: getMusicRoot() })
  }
}

async function readDirGroup(dirPath) {
  const marker = await readVersionMarker(dirPath)
  if (marker) return groupOf(marker)
  return parseVariantSuffix(path.basename(dirPath))
}

async function scanAudioDir(dirPath, kind, artistName, ctx, prefetchedStat = null) {
  const dirStat = prefetchedStat || (await statSafe(dirPath))
  if (!dirStat?.isDirectory()) return null

  const cachedDir = ctx.useCache ? ctx.preloaded.dirsByPath.get(dirPath) || null : null
  if (cachedDir && Math.round(dirStat.mtimeMs) === cachedDir.mtime) {
    const rows = getParsedRowsForDir(ctx.db, ctx.preloaded, dirPath, cachedDir.mtime)
    return { rows, kind, artistName, dirPath, addedAt: cachedDir.mtime, dirGroup: null }
  }

  const entries = await readDirSafe(dirPath)
  const dirGroup = kind === 'album' ? await readDirGroup(dirPath) : null
  const existingRows = ctx.useCache
    ? getRawRowsMapForDir(ctx.db, ctx.preloaded, dirPath)
    : new Map()
  // Sibling lyrics detection from the directory listing avoids 2 extra stat()
  // syscalls per audio file during full and dirty scans.
  const lyricsStems = new Set()
  const audioEntries = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    if (/\.(lrc|ttml)$/i.test(entry.name)) {
      lyricsStems.add(path.basename(entry.name, path.extname(entry.name)))
    } else if (AUDIO_RE.test(entry.name)) {
      audioEntries.push(entry)
    }
  }

  const seen = new Set()
  const albumName = kind === 'album' ? path.basename(dirPath) : null
  const albumKey = kind === 'album' ? makeAlbumKey(artistName, albumName) : ''
  const rows = (
    await mapConcurrent(audioEntries, FILE_TAG_CONCURRENCY, async (file) => {
      const audioPath = path.join(dirPath, file.name)
      const st = await statSafe(audioPath)
      if (!st) return null
      seen.add(audioPath)
      const mtime = Math.round(st.mtimeMs)
      const size = Number(st.size)
      const hasLyrics = lyricsStems.has(path.basename(file.name, path.extname(file.name)))
      let row = existingRows.get(audioPath)
      if (row && row.mtime === mtime && row.size === size) {
        // Lyrics and the version marker can change next to an untouched file.
        const updated = withFolderFacts(row, { hasLyrics, dirGroup })
        if (updated !== row && ctx.persist) ctx.writes.upsertFiles.push(updated)
        row = updated
      } else {
        const songName =
          kind === 'album'
            ? songNameFromFilename(file.name)
            : path.basename(file.name, path.extname(file.name))
        const songKey = songName ? makeSongKey(artistName, songName) : ''
        let tags = {}
        try {
          tags = await readAudioIdentityTags(audioPath)
        } catch {}
        row = makeFileRow({
          path: audioPath,
          parent: dirPath,
          mtime,
          size,
          kind,
          artistName,
          albumName,
          songName,
          songKey,
          albumKey,
          isrc: tags.isrc || null,
          upc: tags.upc || null,
          meta: {
            hasLyrics,
            ...(dirGroup ? { version: dirGroup } : {}),
            ...(tags.album ? { album: tags.album } : {}),
            ...(tags.artist ? { artist: tags.artist } : {}),
            ...(tags.codec ? { codec: tags.codec } : {}),
          },
        })
        if (ctx.persist) ctx.writes.upsertFiles.push(row)
      }
      return row
    })
  ).filter(Boolean)

  const parsedRows = rows.map(parseFileRow)
  if (ctx.persist) {
    _dirParsedRows.set(dirPath, { mtime: Math.round(dirStat.mtimeMs), rows: parsedRows })
    ctx.writes.pruneFiles.push({ parent: dirPath, seen })
    ctx.writes.upsertDirs.push({ dirPath, stat: dirStat, kind, parent: path.dirname(dirPath) })
  }
  return { rows: parsedRows, kind, artistName, dirPath, addedAt: addedAtFromStat(dirStat), dirGroup }
}

function withFolderFacts(row, { hasLyrics, dirGroup }) {
  const { version, ...meta } = parseFileRow(row).metaParsed
  if (Boolean(meta.hasLyrics) === hasLyrics && (version || null) === (dirGroup || null)) return row
  return { ...row, meta: JSON.stringify({ ...meta, hasLyrics, ...(dirGroup ? { version: dirGroup } : {}) }) }
}

function makeFileRow({
  path: rowPath,
  parent,
  mtime,
  size,
  kind,
  artistName = null,
  albumName = null,
  songName = null,
  songKey = null,
  albumKey = null,
  isrc = null,
  upc = null,
  meta = {},
}) {
  return {
    path: rowPath,
    parent,
    mtime,
    size,
    kind,
    artist_name: artistName,
    album_name: albumName,
    song_name: songName,
    song_key: songKey || null,
    album_key: albumKey || null,
    isrc: isrc ? normalizeIsrc(isrc) : null,
    upc: upc ? normalizeUpc(upc) : null,
    meta: JSON.stringify(meta || {}),
  }
}

function parseFileRow(row) {
  let meta = {}
  try {
    meta = JSON.parse(row.meta || '{}')
  } catch {}
  return { ...row, metaParsed: meta, format: audioFormat(row.path, meta.codec) }
}

function aggregateAudioDir({ rows, kind, artistName, dirPath, addedAt, dirGroup }, acc) {
  let versionGroup = dirGroup || null
  if (rows.length === 0) return
  const rel = toRel(dirPath)

  if (kind === 'album') {
    const albumName = rows[0].album_name || path.basename(dirPath)
    let lyricsCount = 0
    const trackSet = new Set()
    for (const row of rows) {
      if (row.metaParsed.hasLyrics) lyricsCount += 1
      if (row.song_key) trackSet.add(row.song_key)
    }
    const title = mostCommon(rows.map((r) => r.metaParsed.album))
    const album = {
      id: rel,
      artistName,
      albumName,
      // The album as tagged; albumName is the folder, which a scheme or a
      // hand rename may decorate ("Meta - EP (2021)").
      title: title || null,
      relPath: rel,
      trackCount: rows.length,
      lyricsCount,
      hasLyrics: lyricsCount > 0,
      formats: [...new Set(rows.map((r) => r.format).filter(Boolean))].sort(),
      addedAt,
    }
    acc.albums.push(album)
    acc.albumDirs.set(rel, { ...album, upcCounts: new Map(), isrcs: new Set() })
    const albumKey = makeAlbumKey(artistName, albumName)
    if (albumKey) {
      if (!acc.albumKeys.has(albumKey)) {
        acc.albumKeys.add(albumKey)
        indexAlbumKey(acc.albumKeysByAlbum, albumKey)
      }
      acc.albumTrackKeys.set(albumKey, trackSet)
    }
    versionGroup =
      dirGroup ||
      rows.find((r) => r.metaParsed.version)?.metaParsed.version ||
      parseVariantSuffix(path.basename(dirPath)) ||
      (rows.some((r) => /\.flac$/i.test(r.path)) ? 'lossless' : null)
    if (versionGroup) {
      const baseAlbumName = albumName.replace(/\s*\((FLAC|ALAC|Atmos|AAC)\)$/i, '')
      const baseKey = makeAlbumKey(artistName, baseAlbumName)
      if (baseKey) {
        if (!acc.albumVersionGroups.has(baseKey)) acc.albumVersionGroups.set(baseKey, new Set())
        acc.albumVersionGroups.get(baseKey).add(versionGroup)
      }
    }
  } else {
    for (const row of rows) {
      acc.singles.push({
        id: toRel(row.path),
        artistName,
        songName: row.song_name || '',
        relPath: toRel(row.path),
        hasLyrics: Boolean(row.metaParsed.hasLyrics),
        format: row.format,
        addedAt: row.mtime,
      })
      if (row.song_key) acc.singlesSongKeys.add(row.song_key)
    }
  }

  for (const row of rows) {
    if (row.song_key) {
      acc.songKeys.add(row.song_key)
      let candidates = acc.songCandidates.get(row.song_key)
      if (!candidates) acc.songCandidates.set(row.song_key, (candidates = []))
      candidates.push({
        rel: toRel(row.path),
        isrc: row.isrc || '',
        album: row.album_name ? albumMatchName(row.album_name) : null,
      })
      if (!acc.songPaths.has(row.song_key)) {
        acc.songPaths.set(row.song_key, toRel(row.path))
      }
    }
    noteFile(acc, {
      rel: toRel(row.path),
      name: row.song_name || '',
      format: row.format,
      group: versionGroup || 'primary',
      isrc: row.isrc || '',
      artist: row.metaParsed.artist || '',
      folderArtist: artistName,
      songKey: row.song_key || '',
    })
    if (row.isrc) {
      acc.isrcs.add(row.isrc)
      if (!acc.isrcPaths.has(row.isrc)) acc.isrcPaths.set(row.isrc, toRel(row.path))
    }
    if (row.upc) acc.upcs.add(row.upc)
    if (kind === 'album') noteAlbumDirTrack(acc, rel, row)
  }
}

function noteFile(acc, file) {
  if (acc.files.has(file.rel)) return
  acc.files.set(file.rel, file)
  const add = (map, key) => {
    if (!key) return
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(file)
  }
  add(acc.titleFiles, file.songKey.slice(file.songKey.lastIndexOf('::') + 2))
  add(acc.isrcFiles, file.isrc)
}

function mostCommon(values) {
  const counts = new Map()
  for (const v of values) if (v) counts.set(v, (counts.get(v) || 0) + 1)
  let best = null
  for (const [v, n] of counts) {
    if (!best || n > best[1] || (n === best[1] && v < best[0])) best = [v, n]
  }
  return best?.[0] || null
}

function addToSetMap(map, key, value) {
  let set = map.get(key)
  if (!set) map.set(key, (set = new Set()))
  set.add(value)
}

function noteAlbumDirTrack(acc, rel, row) {
  const dir = acc.albumDirs.get(rel)
  if (!dir) return
  if (row.upc) {
    dir.upcCounts.set(row.upc, (dir.upcCounts.get(row.upc) || 0) + 1)
    addToSetMap(acc.upcDirs, row.upc, rel)
  }
  if (row.isrc) {
    dir.isrcs.add(row.isrc)
    addToSetMap(acc.isrcDirs, row.isrc, rel)
  }
}

// Keeps a pre-scanned index current while one import lands tracks, so the
// next track of the same import finds the folder without another scan.
export function noteImportedTrack(index, absPath, { isrc = null, upc = null, album = null, songName = null } = {}) {
  if (!index || !absPath) return
  const rel = toRel(path.dirname(absPath))
  const parts = rel.split('/')
  if (parts.length !== 2 || parts[0] === 'Playlists' || parts[1].toLowerCase() === 'singles') return
  const isrcNorm = normalizeIsrc(isrc) || null
  const upcNorm = normalizeUpc(upc) || null
  if (!index.albumDirs.has(rel)) {
    const entry = {
      id: rel,
      artistName: parts[0],
      albumName: parts[1],
      title: album || null,
      relPath: rel,
      trackCount: 0,
      lyricsCount: 0,
      hasLyrics: false,
      addedAt: Date.now(),
    }
    index.albums.push(entry)
    index.albumDirs.set(rel, { ...entry, upcCounts: new Map(), isrcs: new Set() })
    const key = makeAlbumKey(parts[0], parts[1])
    if (key) {
      if (!index.albumKeys.has(key)) {
        index.albumKeys.add(key)
        if (index.albumKeysByAlbum) indexAlbumKey(index.albumKeysByAlbum, key)
      }
      if (!index.albumTrackKeys.has(key)) index.albumTrackKeys.set(key, new Set())
    }
  }
  const dir = index.albumDirs.get(rel)
  dir.trackCount += 1
  const fileRel = toRel(absPath)
  const name = songName || songNameFromFilename(path.basename(absPath))
  const songKey = name ? makeSongKey(parts[0], name) : ''
  if (songKey) {
    index.songKeys.add(songKey)
    index.albumTrackKeys.get(makeAlbumKey(parts[0], parts[1]))?.add(songKey)
    let candidates = index.songCandidates.get(songKey)
    if (!candidates) index.songCandidates.set(songKey, (candidates = []))
    candidates.push({ rel: fileRel, isrc: isrcNorm || '', album: albumMatchName(parts[1]) })
  }
  if (isrcNorm) {
    index.isrcs.add(isrcNorm)
    if (!index.isrcPaths.has(isrcNorm)) index.isrcPaths.set(isrcNorm, fileRel)
  }
  if (upcNorm) index.upcs.add(upcNorm)
  noteAlbumDirTrack(index, rel, { isrc: isrcNorm, upc: upcNorm })
}

function aggregateParsedPlaylistRow(row, acc) {
  const meta = row.metaParsed
  if (meta.catalogPlaylistId) acc.playlistIds.add(meta.catalogPlaylistId)
  if (meta.libraryPlaylistId) acc.playlistIds.add(meta.libraryPlaylistId)
  const fileName = path.basename(row.path)
  const relPath = toRel(row.path)
  acc.playlists.push({
    id: relPath,
    relPath,
    fileName,
    playlistName:
      meta.playlistTitle ||
      path.basename(fileName, path.extname(fileName)) ||
      fileName,
    catalogPlaylistId: meta.catalogPlaylistId || null,
    libraryPlaylistId: meta.libraryPlaylistId || null,
    trackCount: Number(meta.trackCount || 0),
    addedAt: Number(meta.addedAt || row.mtime),
  })
}

const stmtCache = new WeakMap()

function stmt(db, sql) {
  let cache = stmtCache.get(db)
  if (!cache) {
    cache = new Map()
    stmtCache.set(db, cache)
  }
  let prepared = cache.get(sql)
  if (!prepared) {
    prepared = db.prepare(sql)
    cache.set(sql, prepared)
  }
  return prepared
}

function upsertDirRow(db, dirPath, stat, kind, parent) {
  stmt(
    db,
    `INSERT INTO library_dirs (path, mtime, kind, parent) VALUES (?, ?, ?, ?)
     ON CONFLICT(path) DO UPDATE SET mtime = excluded.mtime, kind = excluded.kind, parent = excluded.parent`,
  ).run(dirPath, Math.round(stat?.mtimeMs || 0), kind, parent)
}

function getDirRow(db, dirPath) {
  return stmt(db, 'SELECT path, mtime, kind, parent FROM library_dirs WHERE path = ?').get(dirPath) || null
}

function getDirRowsByParent(db, parent) {
  return stmt(db, 'SELECT path, mtime, kind, parent FROM library_dirs WHERE parent = ?').all(parent)
}

function deleteDirRowsNotIn(db, parent, seenPaths) {
  const existing = getDirRowsByParent(db, parent)
  for (const row of existing) {
    if (seenPaths.has(row.path)) continue
    stmt(db, 'DELETE FROM library_files WHERE parent = ?').run(row.path)
    stmt(db, 'DELETE FROM library_dirs WHERE path = ?').run(row.path)
  }
}

function cleanupVanishedArtists(db, seenArtistDirs) {
  const rows = stmt(db, "SELECT path FROM library_dirs WHERE kind = 'artist'").all()
  for (const row of rows) {
    if (seenArtistDirs.has(row.path)) continue
    const childDirs = getDirRowsByParent(db, row.path).map((c) => c.path)
    for (const child of childDirs) {
      stmt(db, 'DELETE FROM library_files WHERE parent = ?').run(child)
    }
    stmt(db, 'DELETE FROM library_files WHERE parent = ?').run(row.path)
    stmt(db, 'DELETE FROM library_dirs WHERE parent = ?').run(row.path)
    stmt(db, 'DELETE FROM library_dirs WHERE path = ?').run(row.path)
  }
}

function upsertFileRow(db, row) {
  stmt(
    db,
    `INSERT INTO library_files
       (path, parent, mtime, size, kind, artist_name, album_name, song_name, song_key, album_key, isrc, upc, meta)
     VALUES (@path, @parent, @mtime, @size, @kind, @artist_name, @album_name, @song_name, @song_key, @album_key, @isrc, @upc, @meta)
     ON CONFLICT(path) DO UPDATE SET
       parent = excluded.parent,
       mtime = excluded.mtime,
       size = excluded.size,
       kind = excluded.kind,
       artist_name = excluded.artist_name,
       album_name = excluded.album_name,
       song_name = excluded.song_name,
       song_key = excluded.song_key,
       album_key = excluded.album_key,
       isrc = excluded.isrc,
       upc = excluded.upc,
       meta = excluded.meta`,
  ).run(row)
}

function getFileRowsByParent(db, parent) {
  const rows = stmt(db, 'SELECT * FROM library_files WHERE parent = ?').all(parent)
  const byPath = new Map()
  for (const row of rows) byPath.set(row.path, row)
  return byPath
}

function listFileRowsByParent(db, parent) {
  return stmt(db, 'SELECT * FROM library_files WHERE parent = ?').all(parent)
}

function deleteFileRowsNotIn(db, parent, seenPaths) {
  const existing = stmt(db, 'SELECT path FROM library_files WHERE parent = ?').all(parent)
  for (const row of existing) {
    if (seenPaths.has(row.path)) continue
    stmt(db, 'DELETE FROM library_files WHERE path = ?').run(row.path)
  }
}

export function songNameFromFilename(filename) {
  if (!filename) return ''
  let base = String(filename).replace(AUDIO_RE, '')
  // Strip leading "NN. " or "NN - " or "NN " track-number prefix.
  base = base.replace(/^\s*\d{1,3}\s*[.\-]?\s+/, '')
  // Strip the [E]/[C]/[M] choice tags amdp may append.
  base = base.replace(/\s*\[[ECM]\]\s*$/i, '')
  return base.trim()
}

export function parsePlaylistM3uText(text) {
  const lines = String(text || '').split(/\r?\n/)
  let playlistTitle = null
  let catalogPlaylistId = null
  let libraryPlaylistId = null
  let trackCount = 0

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const extInf = trimmed.match(/^#EXTINF:/)
    if (extInf) {
      continue
    }
    if (trimmed.startsWith('#')) {
      const playM = trimmed.match(/^#PLAYLIST:(.+)$/)
      if (playM) {
        playlistTitle = playM[1].trim()
        continue
      }
      const catalogM = trimmed.match(/^#ALACARTE_PLAYLIST_ID:(.+)$/)
      if (catalogM) {
        catalogPlaylistId = catalogM[1].trim()
        continue
      }
      const libM = trimmed.match(/^#ALACARTE_LIBRARY_PLAYLIST_ID:(.+)$/)
      if (libM) {
        libraryPlaylistId = libM[1].trim()
        continue
      }
      continue
    }
    trackCount++
  }

  return {
    playlistTitle: playlistTitle || null,
    catalogPlaylistId: catalogPlaylistId || null,
    libraryPlaylistId: libraryPlaylistId || null,
    trackCount,
  }
}

async function readPlaylistM3uFileMeta(absPath) {
  try {
    const text = await fsp.readFile(absPath, 'utf8')
    return parsePlaylistM3uText(text)
  } catch {
    return {
      playlistTitle: null,
      catalogPlaylistId: null,
      libraryPlaylistId: null,
      trackCount: 0,
    }
  }
}

export function resolvePlaylistM3u8AbsPath(musicRoot, relPath) {
  const root = path.resolve(String(musicRoot || ''))
  const playlistsRoot = path.join(root, 'Playlists')
  const normalized = String(relPath || '')
    .split(/[\\/]+/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (normalized.length === 0) {
    throw new Error('invalid playlist path')
  }
  if (normalized.some((p) => p.startsWith('.'))) {
    throw new Error('invalid playlist path')
  }
  const abs = path.resolve(root, ...normalized)
  if (!(abs === playlistsRoot || abs.startsWith(`${playlistsRoot}${path.sep}`))) {
    throw new Error('out of playlists directory')
  }
  if (!/\.m3u8$/i.test(abs)) {
    throw new Error('not an m3u8 file')
  }
  return abs
}

export async function purgePlaylistExportsSharingIds(
  musicRoot,
  { playlistId, libraryPlaylistId, keepAbsPath },
) {
  const playlistsDir = path.join(musicRoot, 'Playlists')
  const catalogStr = playlistId ? String(playlistId).trim() : ''
  const libraryStr = libraryPlaylistId ? String(libraryPlaylistId).trim() : ''
  if (!catalogStr && !libraryStr) return

  const entries = await readDirSafe(playlistsDir)
  const keepResolved = keepAbsPath ? path.resolve(keepAbsPath) : null

  for (const entry of entries) {
    if (!entry.isFile() || !/\.m3u8$/i.test(entry.name)) continue
    const abs = path.join(playlistsDir, entry.name)
    if (keepResolved && path.resolve(abs) === keepResolved) continue
    const meta = await readPlaylistM3uFileMeta(abs)
    const matchCatalog = Boolean(catalogStr && meta.catalogPlaylistId === catalogStr)
    const matchLibrary = Boolean(libraryStr && meta.libraryPlaylistId === libraryStr)
    if (matchCatalog || matchLibrary) {
      await fsp.unlink(abs).catch(() => null)
      const stem = path.basename(abs, path.extname(abs))
      for (const ext of ['.jpg', '.jpeg', '.png', '.webp']) {
        await fsp.unlink(path.join(playlistsDir, `${stem}${ext}`)).catch(() => null)
      }
      const companionDir = path.join(playlistsDir, stem)
      const companionStat = await fsp.stat(companionDir).catch(() => null)
      if (companionStat?.isDirectory()) {
        await fsp.rm(companionDir, { recursive: true, force: true }).catch(() => null)
      }
    }
  }
}

export async function isPlaylistInLibrary(playlistId, preScannedIndex = null) {
  if (!playlistId) return false
  const index = preScannedIndex || (await getCachedIndex())
  return index.playlistIds.has(String(playlistId))
}

export async function hasAlbumInLibrary(artistName, albumName, preScannedIndex = null, upc = null) {
  const index = preScannedIndex || (await getCachedIndex())
  const upcNorm = normalizeUpc(upc)
  if (upcNorm && index.upcs?.has(upcNorm)) return true
  const key = makeAlbumKey(artistName, stripTrailingYear(albumName))
  if (!key) return false
  if (index.albumKeys.has(key)) return true
  // multi-artist releases are often imported under a shorter artist folder
  if (index.albumKeysByAlbum) return isAlbumKeyVariantMatchIndexed(index.albumKeysByAlbum, key)
  return isAlbumKeyVariantMatch(index.albumKeys, key)
}

export async function getAlbumTrackPresence(artistName, albumName, tracks, preScannedIndex = null) {
  const index = preScannedIndex || (await getCachedIndex())
  const albumKey = makeAlbumKey(artistName, albumName)
  const albumTrackSet = albumKey ? index.albumTrackKeys.get(albumKey) || null : null
  const singlesSet = index.singlesSongKeys || new Set()
  const isrcSet = index.isrcs || new Set()
  const present = {}
  let count = 0
  let isrcCount = 0
  for (const track of tracks || []) {
    const id = String(track?.id || '')
    if (!id) continue
    const songKey = makeSongKey(artistName, track?.name || '')
    const isrcNorm = normalizeIsrc(track?.isrc)
    const byIsrc = Boolean(isrcNorm && isrcSet.has(isrcNorm))
    const has = Boolean(
      (songKey && ((albumTrackSet && albumTrackSet.has(songKey)) || singlesSet.has(songKey))) ||
        byIsrc,
    )
    if (byIsrc) isrcCount += 1
    present[id] = has
    if (has) count += 1
  }
  const expected = (tracks || []).length
  return {
    tracks: present,
    present: count,
    expected,
    // A folder keyed by Apple's album artist may not exist when files were
    // imported under a different artist spelling; every track matching by
    // ISRC is still proof the album is on disk.
    complete:
      expected > 0 &&
      count === expected &&
      (Boolean(albumTrackSet) || (count > 0 && isrcCount === count)),
    folderExists: Boolean(albumTrackSet),
  }
}

export async function hasSongInLibrary(artistName, songName, preScannedIndex = null, isrc = null) {
  const index = preScannedIndex || (await getCachedIndex())
  const isrcNorm = normalizeIsrc(isrc)
  if (isrcNorm && index.isrcs?.has(isrcNorm)) return true
  const key = makeSongKey(artistName, songName)
  if (!key) return false
  return index.songKeys.has(key)
}

// Absolute path of an existing library file for this song, or null. ISRC
// wins. Otherwise an artist/title match counts on the same album (an owned
// clean/explicit twin or re-registered release is still that album's track),
// or as a loose Singles file whose ISRC does not contradict. A title match on
// a different album never counts, so "Intro" or a live cut is not linked.
// Without an ISRC a loose file cannot be told from another version;
// `sameAlbumOnly` leaves those out for callers that can still look it up.
export async function findSongPathInLibrary(
  artistName,
  songName,
  isrc = null,
  preScannedIndex = null,
  { album = null, sameAlbumOnly = false } = {},
) {
  const index = preScannedIndex || (await getCachedIndex())
  const isrcNorm = normalizeIsrc(isrc)
  const byIsrc = isrcNorm ? index.isrcPaths?.get(isrcNorm) : null
  if (byIsrc) return path.join(getMusicRoot(), byIsrc)
  const key = makeSongKey(artistName, songName)
  const wantAlbum = album ? albumMatchName(album) : null
  const conflicts = (c) => Boolean(isrcNorm && c.isrc && c.isrc !== isrcNorm)
  const match = (key && index.songCandidates?.get(key) || []).find((c) =>
    sameAlbumOnly
      ? wantAlbum && c.album === wantAlbum
      : wantAlbum
        ? c.album === wantAlbum || (!c.album && !conflicts(c))
        : !conflicts(c),
  )
  return match ? path.join(getMusicRoot(), match.rel) : null
}

// Folder names went through sanitizeSegment, so compare requested album
// names in the same form.
export function albumMatchName(name) {
  return normalizeForMatchKey(stripTrailingYear(sanitizeSegment(name))).toLowerCase()
}

function plainAlbumKey(name) {
  const base = String(name || '').replace(/\s*\((FLAC|ALAC|Atmos|AAC)\)$/i, '')
  return albumMatchName(base)
}

function nameTokens(name) {
  return sanitizeSegment(normalizeForMatchKey(name))
    .toLowerCase()
    .split(' ')
    .filter((t) => t && t !== '_')
}

function artistOverlaps(existingName, wanted) {
  const have = nameTokens(existingName)
  if (!have.length) return false
  const haveKey = have.join(' ')
  for (const name of wanted) {
    const need = nameTokens(name)
    if (!need.length) continue
    if (need.join(' ') === haveKey) return true
    if (need.every((t) => have.includes(t)) || have.every((t) => need.includes(t))) return true
  }
  return false
}

function albumDirFromRel(root, rel) {
  if (!rel || typeof rel !== 'string') return null
  const parts = rel.split('/').filter(Boolean)
  if (parts.length !== 2) return null
  if (parts[0] === 'Playlists' || parts.some((p) => p === '.' || p === '..' || p.startsWith('.'))) return null
  const abs = path.resolve(root, parts[0], parts[1])
  const rootResolved = path.resolve(root)
  if (abs !== rootResolved && !abs.startsWith(`${rootResolved}${path.sep}`)) return null
  return abs
}

// Where this release already lives, or null. Used only when a custom scheme
// or the primary-artist option would otherwise write a second copy.
//
// 1. Barcode: a folder holding the UPC counts when its name is this album
//    (folder or tag) or most of its tracks carry the UPC. Some folders mix
//    tracks of several releases, so a stray track is not enough.
// 2. Name: one artist/album folder (year and "A" vs "A & B" aside); two
//    equally plausible folders are not guessed at.
// 3. ISRC: one folder holding most of the release's tracks, which also
//    finds folders renamed by hand or never tagged with a UPC.
// Ties are broken by path so the answer never depends on scan order.
export async function findExistingReleaseDir({
  upc,
  isrcs = [],
  artists,
  album,
  variant = null,
  index: preScannedIndex = null,
} = {}) {
  // Album and song jobs ask at most twice per download, so a fresh walk is
  // cheap there; imports that ask per track pass the index they keep.
  let index = preScannedIndex
  if (!index) {
    try {
      index = await scanLibrary()
    } catch {
      return null
    }
  }
  const root = getMusicRoot()
  const wantVariant = variant || null
  const wantAlbum = plainAlbumKey(album)
  const usable = async (rel) => {
    const abs = albumDirFromRel(root, rel)
    if (!abs || (parseVariantSuffix(path.basename(abs)) || null) !== wantVariant) return null
    const st = await fsp.stat(abs).catch(() => null)
    return st?.isDirectory() ? abs : null
  }
  const namedLike = (dir) =>
    Boolean(wantAlbum) &&
    (plainAlbumKey(dir.albumName) === wantAlbum || (dir.title && plainAlbumKey(dir.title) === wantAlbum))

  const upcNorm = normalizeUpc(upc)
  if (upcNorm) {
    const picks = []
    for (const rel of index.upcDirs?.get(upcNorm) || []) {
      const dir = index.albumDirs?.get(rel)
      if (!dir) continue
      const share = (dir.upcCounts.get(upcNorm) || 0) / Math.max(1, dir.trackCount)
      const named = namedLike(dir)
      if (!named && share <= 0.5) continue
      picks.push({ rel, named, share })
    }
    picks.sort((a, b) => Number(b.named) - Number(a.named) || b.share - a.share || (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
    for (const pick of picks) {
      const abs = await usable(pick.rel)
      if (abs) return abs
    }
  }

  if (wantAlbum) {
    const wanted = (Array.isArray(artists) ? artists : [artists]).filter(Boolean)
    const hits = []
    for (const dir of index.albumDirs?.values() || []) {
      if (!namedLike(dir)) continue
      if (!artistOverlaps(dir.artistName, wanted)) continue
      const abs = await usable(dir.relPath)
      if (abs) hits.push(abs)
    }
    const unique = [...new Set(hits)]
    if (unique.length === 1) return unique[0]
    if (unique.length > 1) return null
  }

  const wantIsrcs = [...new Set((isrcs || []).map(normalizeIsrc).filter(Boolean))]
  if (wantIsrcs.length) {
    const counts = new Map()
    for (const isrc of wantIsrcs) {
      for (const rel of index.isrcDirs?.get(isrc) || []) counts.set(rel, (counts.get(rel) || 0) + 1)
    }
    const best = [...counts].filter(([, n]) => n * 2 > wantIsrcs.length).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]
    if (best) return usable(best[0])
  }
  return null
}

export async function getAlbumVersionGroups(artistName, albumName, upc = null, preScannedIndex = null) {
  const index = preScannedIndex || (await scanLibraryOnce())
  const groups = new Set()
  const upcNorm = normalizeUpc(upc)
  if (upcNorm && index.upcs.has(upcNorm)) groups.add('lossless')
  const baseKey = makeAlbumKey(artistName, albumName)
  if (index.albumKeys.has(baseKey)) groups.add('lossless')
  for (const g of index.albumVersionGroups.get(baseKey) || []) groups.add(g)
  return groups
}

export function makeAlbumKey(artistName, albumName) {
  return makeAlbumMatchKey(artistName, albumName)
}

export function makeSongKey(artistName, songName) {
  return makeSongMatchKey(artistName, songName)
}

function readDirSafe(dir) {
  return fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
}

function toRel(absPath) {
  return path.relative(getMusicRoot(), absPath).split(path.sep).join('/')
}
