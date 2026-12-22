import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'

import { getSongsByIsrc, isReleasedTrack, resolveSongTrack, searchCatalog } from './appleApi.mjs'
import {
  normalizeIsrc,
  normalizeUpc,
  readAudioDuration,
  readAudioIdentityTags,
  readTrackTags,
} from './audioTags.mjs'
import { readVersionMarker, writeVersionMarker } from './folderLayout.mjs'
import { AUDIO_RE, albumMatchName, songNameFromFilename } from './libraryIndex.mjs'
import { normalizeForMatchKey } from './libraryMatchKey.mjs'
import { repointPlaylists } from './playlistExport.mjs'
import { audioFormat, isLosslessFormat, isLossyFormat, parseVariantSuffix } from './qualityGroups.mjs'
import { creditNames } from './recordingMatch.mjs'

// Replaces lossy library files with the lossless version of the same track.
// The old file is deleted at the end, so a track is only taken when it is
// certain to be the same one, and everything else keeps the file it has.

const DURATION_TOLERANCE_SEC = 3

// The lossy files of the library, one entry per album folder and one per
// loose single.
export function upgradeGroups(index) {
  const folders = new Map()
  for (const file of index.files.values()) {
    const dir = path.posix.dirname(file.rel)
    if (!folders.has(dir)) folders.set(dir, [])
    folders.get(dir).push(file)
  }
  const groups = []
  for (const [dir, files] of folders) {
    // An "(AAC)" folder is an extra version, asked for next to the other one.
    if (parseVariantSuffix(path.posix.basename(dir)) === 'aac') continue
    const lossless = files.filter((f) => isLosslessFormat(f.format))
    const hasLossless = (f) =>
      lossless.some((l) => (f.isrc && l.isrc ? f.isrc === l.isrc : f.songKey && f.songKey === l.songKey))
    const lossy = files.filter((f) => isLossyFormat(f.format) && !hasLossless(f))
    if (lossy.length === 0) continue
    const album = index.albumDirs.get(dir)
    const entry = (id, name, tracks) => ({
      id,
      kind: album ? 'album' : 'single',
      name,
      artistName: tracks[0].folderArtist,
      formats: [...new Set(tracks.map((f) => f.format))].sort(),
      files: tracks.map((f) => f.rel).sort(),
    })
    if (album) groups.push(entry(dir, album.title || album.albumName, lossy))
    else for (const file of lossy) groups.push(entry(file.rel, file.name, [file]))
  }
  return groups.sort((a, b) => a.artistName.localeCompare(b.artistName) || a.name.localeCompare(b.name))
}

function unavailable(message) {
  return Object.assign(new Error(message), { code: 'NOT_AVAILABLE' })
}

const titleKey = (title) => normalizeForMatchKey(title).toLowerCase()

// How surely `song` is on the album the file belongs to, 0 when it is not.
// The same recording on another release has other tags and another number.
function albumScore(song, { album, upc }) {
  if (!album) return 1
  const albums = song.relationships?.albums?.data || []
  if (upc && albums.some((a) => normalizeUpc(a.attributes?.upc) === upc)) return 3
  const names = [song.attributes?.albumName, ...albums.map((a) => a.attributes?.name)].filter(Boolean)
  if (names.includes(album)) return 2
  return names.some((name) => albumMatchName(name) === albumMatchName(album)) ? 1 : 0
}

function albumIdOf(song, wanted) {
  const albums = song.relationships?.albums?.data || []
  const match = albums.find((a) => albumScore({ attributes: { albumName: a.attributes?.name } }, wanted) > 0)
  return (match || albums[0])?.id || /\/album\/(?:[^/]+\/)?(\d+)/.exec(song.attributes?.url || '')?.[1] || null
}

// The Apple Music track a library file is a copy of: by ISRC, or for files
// without one by title, artist, album and length together.
export async function findUpgradeSource(file, { settings, retry = (fn) => fn() }) {
  const storefront = settings?.storefront || 'us'
  const language = settings?.language || 'en-US'
  const tags = await readTrackTags(file)
  const identity = await readAudioIdentityTags(file)
  const folder = path.basename(path.dirname(file))
  const wanted = {
    album: tags.album || (folder.toLowerCase() === 'singles' ? null : folder),
    upc: identity.upc || tags.upc,
  }
  const best = (songs) =>
    songs
      .map((song) => ({ song, score: albumScore(song, wanted) }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)[0]?.song

  const isrc = normalizeIsrc(identity.isrc || tags.isrc)
  let song
  if (isrc) {
    const json = await retry(() => getSongsByIsrc({ storefront, isrcs: [isrc], language, include: 'albums' }))
    song = best(json?.data || [])
  } else {
    const title = tags.title || songNameFromFilename(path.basename(file))
    const artist = tags.artist || tags.albumArtist || path.basename(path.dirname(path.dirname(file)))
    const artists = creditNames(artist)
    const seconds = await readAudioDuration(file)
    const json = await retry(() =>
      searchCatalog({ storefront, term: `${artist} ${title}`, types: 'songs', limit: 25, language }),
    )
    const same = (json?.results?.songs?.data || []).filter(({ attributes: a }) => {
      if (!a || !seconds || titleKey(a.name) !== titleKey(title)) return false
      if (Math.abs(a.durationInMillis / 1000 - seconds) > DURATION_TOLERANCE_SEC) return false
      return [...creditNames(a.artistName)].some((name) => artists.has(name))
    })
    // Clean and explicit versions differ in nothing else.
    const clean = settings?.explicitFilter === 'clean'
    const preferred = same.filter((s) => (s.attributes.contentRating === 'explicit') !== clean)
    song = best(preferred) || best(same)
  }
  if (!song) throw unavailable('Not found on Apple Music')

  const { album, track } = await retry(() =>
    resolveSongTrack({ storefront, songId: song.id, albumId: albumIdOf(song, wanted), language }),
  )
  if (!isReleasedTrack(track)) throw unavailable('Not available on Apple Music in this storefront')
  const traits = track.attributes.audioTraits
  if (Array.isArray(traits) && !traits.some((trait) => /lossless/.test(trait))) throw noLosslessError()
  return {
    songId: String(track.id),
    albumId: String(album.id),
    isrc: track.attributes.isrc || isrc || null,
    upc: album.attributes?.upc || null,
    seconds: track.attributes.durationInMillis / 1000 || null,
    artworkTemplate: album.attributes?.artwork?.url || null,
    tags,
  }
}

function noLosslessError() {
  return unavailable('Apple Music has no lossless version')
}

// amdp falls back to AAC on its own when a track has no lossless stream, and
// converting that to FLAC would only hide it.
export async function assertLosslessDownload(file) {
  const { codec } = await readAudioIdentityTags(file)
  if (!isLosslessFormat(audioFormat(file, codec))) throw noLosslessError()
}

export async function assertFullLength(file, seconds) {
  const got = await readAudioDuration(file)
  if (!got) throw new Error('the downloaded file cannot be read')
  if (seconds && got < seconds - DURATION_TOLERANCE_SEC) throw new Error('the downloaded file is incomplete')
}

const exists = (file) => fsp.stat(file).then(() => true, () => false)

// Puts `staged` in the place of `oldFile`, under the same name. The new file
// is complete before the old one goes. Returns its path.
export async function replaceLibraryFile(oldFile, staged) {
  const dir = path.dirname(oldFile)
  const stem = path.basename(oldFile, path.extname(oldFile))
  const dest = path.join(dir, `${stem}${path.extname(staged)}`)
  if (dest !== oldFile && (await exists(dest))) throw new Error(`${path.basename(dest)} already exists`)
  const tmp = path.join(dir, `.${crypto.randomUUID()}.upgrade-tmp`)
  try {
    await fsp.copyFile(staged, tmp)
    await fsp.rename(tmp, dest)
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {})
    throw err
  }
  if (dest !== oldFile) {
    try {
      await fsp.rm(oldFile)
    } catch (err) {
      await fsp.rm(dest, { force: true }).catch(() => {})
      throw err
    }
  }
  // Lyrics that are already there may have been edited.
  const stagedStem = staged.slice(0, -path.extname(staged).length)
  for (const ext of ['.lrc', '.ttml']) {
    const lyrics = path.join(dir, `${stem}${ext}`)
    if (!(await exists(lyrics))) await fsp.copyFile(`${stagedStem}${ext}`, lyrics).catch(() => {})
  }
  await repointPlaylists(oldFile, dest).catch((err) => console.error('playlist update failed:', err.message))
  return dest
}

// A folder downloaded as AAC says so in its version marker, until the last
// lossy file in it is gone.
export async function refreshVersionMarker(dir, quality) {
  if ((await readVersionMarker(dir)) !== 'aac') return
  for (const name of await fsp.readdir(dir)) {
    if (!AUDIO_RE.test(name)) continue
    const { codec } = await readAudioIdentityTags(path.join(dir, name))
    if (!isLosslessFormat(audioFormat(name, codec))) return
  }
  await writeVersionMarker(dir, quality)
}
