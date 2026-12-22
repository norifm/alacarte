import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

// #61: the export linked Muse's "Starlight" for The Supermen Lovers' one, and
// the missing count disagreed with an export that had every track.
process.env.APPLE_GATEWAY_INTERVAL_MS = '0'
process.env.APPLE_GATEWAY_MIN_INTERVAL_MS = '0'
const config = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-identity-'))
const music = await fsp.mkdtemp(path.join(os.tmpdir(), 'alacarte-identity-music-'))
process.env.AMDL_CONFIG_DIR = config
process.env.AMDL_MUSIC_PATH = music
process.env.AMDL_SECRET_KEY = crypto.randomBytes(32).toString('hex')

// Apple's album for the enqueue test: a compilation, so its album artist says
// nothing about the song.
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => {
    const u = String(url)
    if (u === 'https://music.apple.com') return new Response('<script src="/assets/index~a.js"></script>')
    if (u.includes('/assets/index~')) return new Response('x="eyJa.eyJb.sig"')
    const song = {
        id: '17769882',
        type: 'songs',
        attributes: { name: 'Heaven', artistName: 'DJ Sammy & Yanou featuring Do', isrc: 'USRE50200231', playParams: { id: '17769882' } },
        relationships: { albums: { data: [{ id: '5' }] } },
    }
    if (u.includes('/songs/')) return Response.json({ data: [song] })
    return Response.json({
        data: [{
            id: '5',
            type: 'albums',
            attributes: { name: 'Club Hits', artistName: 'Various Artists', trackCount: 1, url: '' },
            relationships: { tracks: { data: [song] } },
        }],
    })
}

const { ensureConfigDir } = await import('../lib/settingsStore.mjs')
const { loadSecretsAtBoot } = await import('../lib/secretKey.mjs')
await ensureConfigDir(config)
loadSecretsAtBoot(config)
const { buildMinimalFlacWithTags } = await import('../lib/audioTags.mjs')
const { getDb } = await import('../lib/db.mjs')
const { emitEvent, onEvent } = await import('../lib/eventBus.mjs')
const { invalidateLibraryCache } = await import('../lib/libraryIndex.mjs')
const { enqueueSong, setQueuePaused } = await import('../lib/queue.mjs')
const { defaultDeps, downloadPlaylistMissing, followPlaylist, syncFollowedPlaylist } = await import('../lib/playlistSync.mjs')
const { readPlaylistsStore, unfollowPlaylist } = await import('../lib/followedPlaylistsStore.mjs')

setQueuePaused(true)
test.after(async () => {
    globalThis.fetch = realFetch
    await fsp.rm(config, { recursive: true, force: true })
    await fsp.rm(music, { recursive: true, force: true })
})
test.beforeEach(async () => {
    for (const name of await fsp.readdir(music)) await fsp.rm(path.join(music, name), { recursive: true })
    for (const id of Object.keys((await readPlaylistsStore()).playlists)) await unfollowPlaylist(id)
    invalidateLibraryCache()
})

async function addFile(rel, { isrc, artist } = {}) {
    await fsp.mkdir(path.dirname(path.join(music, rel)), { recursive: true })
    await fsp.writeFile(
        path.join(music, rel),
        buildMinimalFlacWithTags({ isrc, extra: artist ? { ARTIST: artist } : {} }),
    )
    invalidateLibraryCache()
}

const song = (id, name, artistName, isrc = null) => ({
    id, catalogId: id, name, artistName, isrc, catalogAlbumId: null, downloadable: true,
})
const STARLIGHT = song('1814875835', 'Starlight', 'The Supermen Lovers & Mani Hoffman', 'FR48U0000010')
const HEAVEN = song('17769882', 'Heaven', 'DJ Sammy & Yanou featuring Do', 'USRE50200231')

function depsFor(tracks) {
    return {
        ...defaultDeps,
        fetchSource: async () => ({ meta: { name: 'Club' }, tracks }),
        enqueue: async ({ songId }) => ({ id: `job-${songId}` }),
    }
}

let n = 0
// Follows a playlist of these tracks; returns its missing count and export.
async function follow(tracks) {
    const deps = depsFor(tracks)
    const id = `pl.${++n}`
    const { playlist } = await followPlaylist({ catalogId: id, deps })
    return { id, deps, missing: playlist.missingTrackCount, entries: await entries() }
}

async function entries() {
    const text = await fsp.readFile(path.join(music, 'Playlists', 'Club.m3u8'), 'utf8').catch(() => '')
    return text.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.replace('../', ''))
}

async function finishJob(job) {
    const updated = new Promise((resolve) => {
        const off = onEvent((evt) => {
            if (evt.type !== 'playlist-following.updated') return
            off()
            resolve(evt.data)
        })
    })
    emitEvent('job.update', { id: 'j', kind: 'song', status: 'done', quality: 'flac', ...job })
    return updated
}

test('two artists with the same title: the requested recording is linked', async () => {
    await addFile('Muse/Black Holes/02. Starlight.flac', { isrc: 'GBAHT1500284', artist: 'Muse' })
    await addFile('The Supermen Lovers/The Player/03. Starlight.flac', { isrc: 'FR48U0000010', artist: 'The Supermen Lovers & Mani Hoffman' })
    await addFile('Alex Adair/Heaven/01. Heaven.flac', { isrc: 'GBARL1500918', artist: 'Alex Adair' })
    await addFile('DJ Sammy/Heaven/01. Heaven.flac', { isrc: 'USRE50200231', artist: 'DJ Sammy & Yanou featuring Do' })
    const r = await follow([STARLIGHT, HEAVEN])
    assert.deepEqual(r.entries, ['The Supermen Lovers/The Player/03. Starlight.flac', 'DJ Sammy/Heaven/01. Heaven.flac'])
    assert.equal(r.missing, 0)
})

test('without ISRCs the credited artists decide', async () => {
    await addFile('Muse/Black Holes/02. Starlight.flac', { artist: 'Muse' })
    await addFile('The Supermen Lovers/The Player/03. Starlight.flac')
    await addFile('Various Artists/Club/07. Heaven.flac', { artist: 'DJ Sammy & Yanou feat. Do' })
    await addFile('Alex Adair/Heaven/01. Heaven.flac')
    const r = await follow([{ ...STARLIGHT, isrc: null }, { ...HEAVEN, isrc: null }])
    assert.deepEqual(r.entries, ['The Supermen Lovers/The Player/03. Starlight.flac', 'Various Artists/Club/07. Heaven.flac'])
    assert.equal(r.missing, 0)
})

test('another artist with the title counts as missing and is not linked', async () => {
    await addFile('Muse/Black Holes/02. Starlight.flac', { isrc: 'GBAHT1500284', artist: 'Muse' })
    const r = await follow([STARLIGHT])
    assert.deepEqual(r.entries, [])
    assert.equal(r.missing, 1)

    assert.equal((await downloadPlaylistMissing(r.id, { deps: r.deps })).queued, 1)
    const waiting = getDb().prepare('SELECT song_id FROM playlist_backfill WHERE playlist_id = ?').all(r.id)
    assert.deepEqual(waiting.map((row) => row.song_id), [STARLIGHT.id], 'download missing asks for the right one')
})

test('a reissue by the same credited artists counts as the recording', async () => {
    await addFile('DJ Sammy/Best Of/04. Heaven.flac', { isrc: 'DEAAA0000001', artist: 'DJ Sammy & Yanou featuring Do' })
    const r = await follow([HEAVEN])
    assert.deepEqual(r.entries, ['DJ Sammy/Best Of/04. Heaven.flac'])
    assert.equal(r.missing, 0)
})

test('a finished download is remembered by catalog id', async () => {
    await addFile('Muse/Black Holes/02. Starlight.flac', { artist: 'Muse' })
    // A library playlist: its own track id and no ISRC.
    const libraryTrack = { ...STARLIGHT, id: 'i.abc', isrc: null }
    const r = await follow([libraryTrack])
    assert.equal(r.missing, 1)

    const file = 'Supermen Lovers, The/Player/03. Starlight (Radio Edit).flac'
    await addFile(file, { isrc: 'FR48U0000099' })
    // Queued from elsewhere, and resolved to another id on the album.
    const event = await finishJob({ songId: '999', requestedSongId: STARLIGHT.id, isrc: 'FR48U0000099', file })
    assert.equal(event.missingTrackCount, 0)
    assert.deepEqual(await entries(), [file])

    const deps = depsFor([libraryTrack])
    const synced = await syncFollowedPlaylist(r.id, { deps })
    assert.equal(synced.playlist.missingTrackCount, 0)
    assert.deepEqual(await entries(), [file], 'a later sync keeps the link')

    // Moved by a library reorganisation: the recorded ISRC still finds it.
    await fsp.rm(path.join(music, 'Supermen Lovers, The'), { recursive: true })
    await addFile('New Place/Player/Radio Edit.flac', { isrc: 'FR48U0000099' })
    await syncFollowedPlaylist(r.id, { deps })
    assert.deepEqual(await entries(), ['New Place/Player/Radio Edit.flac'])
})

test('tracks that landed while the sync ran are not left in the missing count', async () => {
    const deps = depsFor([STARLIGHT, HEAVEN])
    deps.enqueue = async ({ songId }) => {
        if (songId === STARLIGHT.id) {
            await addFile('The Supermen Lovers/The Player/03. Starlight.flac', { isrc: 'FR48U0000010' })
        }
        return { id: songId }
    }
    await followPlaylist({ catalogId: 'pl.during', deps: depsFor([]) })
    const { playlist } = await syncFollowedPlaylist('pl.during', { deps })
    assert.equal(playlist.missingTrackCount, 1)
    const { trackIndex } = (await readPlaylistsStore()).playlists['pl.during']
    assert.deepEqual(trackIndex.map((t) => [t.catalogId, t.isrc]), [[STARLIGHT.id, 'FR48U0000010'], [HEAVEN.id, 'USRE50200231']])
})

test('a same-titled compilation track does not stop the download of the right song', async () => {
    await addFile('Various Artists/Deep House/01. Heaven.flac', { isrc: 'GBARL1500918', artist: 'Alex Adair' })
    const job = await enqueueSong({ songId: HEAVEN.id, followedPlaylistId: 'pl.x' })
    assert.equal(job.requestedSongId, HEAVEN.id)
    assert.equal(job.isrc, 'USRE50200231')
})
