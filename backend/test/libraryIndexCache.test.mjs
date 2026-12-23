import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-index-cache-'))
process.env.AMDL_CONFIG_DIR = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-index-cfg-'))
process.env.AMDL_MUSIC_PATH = root

const { buildMinimalFlacWithTags } = await import('../lib/audioTags.mjs')
const { writeVersionMarker } = await import('../lib/folderLayout.mjs')
const lib = await import('../lib/libraryIndex.mjs')

// Folder mtimes are compared in whole milliseconds.
const tick = () => new Promise((r) => setTimeout(r, 15))

async function addTrack(relPath, tags = {}) {
  const file = path.join(root, relPath)
  await fsp.mkdir(path.dirname(file), { recursive: true })
  await fsp.writeFile(file, buildMinimalFlacWithTags(tags))
  await tick()
  return file
}

beforeEach(async () => {
  for (const name of await fsp.readdir(root)) await fsp.rm(path.join(root, name), { recursive: true })
  lib.invalidateLibraryCache()
  await lib.scanLibrary()
})

test('lyrics and a version marker added next to an untouched file are picked up and kept', async () => {
  const file = await addTrack('Artist/Album/01. Song.m4a')
  const dir = path.dirname(file)
  await writeVersionMarker(dir, 'aac')
  await tick()
  const key = lib.makeAlbumKey('Artist', 'Album')
  let index = await lib.scanLibrary()
  assert.equal(index.albums[0].hasLyrics, false)
  assert.deepEqual([...index.albumVersionGroups.get(key)], ['aac'])

  await fsp.writeFile(path.join(dir, '01. Song.lrc'), 'x')
  await writeVersionMarker(dir, 'alac')
  await tick()
  await lib.scanLibrary()
  await addTrack('Other/Album/01. Song.m4a')
  // This scan takes the first album from the cache.
  index = await lib.scanLibrary()
  const album = index.albums.find((a) => a.artistName === 'Artist')
  assert.equal(album.hasLyrics, true)
  assert.deepEqual([...index.albumVersionGroups.get(key)], ['lossless'])
})

test('of two files with one ISRC the same one wins, whichever folder was read last', async () => {
  const isrc = 'USUM72500427'
  await addTrack('A/One/01. Song.flac', { isrc })
  await addTrack('B/Two/01. Song.flac', { isrc })
  assert.equal((await lib.scanLibrary()).isrcPaths.get(isrc), 'A/One/01. Song.flac')
  await addTrack('A/One/02. More.flac')
  assert.equal((await lib.scanLibrary()).isrcPaths.get(isrc), 'A/One/01. Song.flac')
})

test('an older scan that finishes last does not become the index', async () => {
  await addTrack('A/Changing/01. First.flac')
  await lib.scanLibrary()
  await addTrack('B/Slow/01. Song.flac')

  const { readdir } = fsp
  let release
  let reached
  const blocked = new Promise((r) => (reached = r))
  fsp.readdir = async (dir, ...rest) => {
    if (!release && String(dir).endsWith(`B${path.sep}Slow`)) {
      await new Promise((r) => {
        release = r
        reached()
      })
    }
    return readdir(dir, ...rest)
  }
  try {
    const older = lib.scanLibrary()
    await blocked
    await addTrack('A/Changing/02. Second.flac')
    assert.equal((await lib.scanLibrary()).files.size, 3)
    release()
    await older
  } finally {
    fsp.readdir = readdir
  }
  assert.equal((await lib.scanLibrary()).files.size, 3)
})

test('an import extends its own index, not the shared one', async () => {
  await addTrack('Artist/Album/01. Song.flac')
  const shared = await lib.scanLibrary()
  const own = await lib.scanLibraryForImport()
  assert.notEqual(own, shared)
  lib.noteImportedTrack(own, path.join(root, 'New', 'Record', '01. Track.flac'))
  assert.equal(own.albums.length, 2)
  assert.equal((await lib.scanLibraryOnce()).albums.length, 1)
  assert.equal((await lib.scanLibrary()).albums.length, 1)
})

test('sameAlbumOnly leaves out loose files, which may be another version', async () => {
  await addTrack('Artist/Singles/Song.flac', { isrc: 'USUM72500427' })
  const index = await lib.scanLibrary()
  const find = (isrc, sameAlbumOnly) =>
    lib.findSongPathInLibrary('Artist', 'Song', isrc, index, { album: 'Album', sameAlbumOnly })
  assert.equal(await find(null, true), null)
  assert.equal(await find('GBAAA2500001', false), null)
  assert.ok(await find('USUM72500427', false))
})
