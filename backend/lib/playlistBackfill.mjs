import { emitEvent, onEvent } from './eventBus.mjs'
import { runInLane } from './appleGateway.mjs'
import { getDb, inTransaction } from './db.mjs'
import { scanLibraryOnce } from './libraryIndex.mjs'
import { findRecording } from './recordingMatch.mjs'
import { failedServiceOf } from './serviceErrors.mjs'
import { markTracksSeen, readPlaylistsStore } from './followedPlaylistsStore.mjs'
import { enqueueSong, getQueueState, listJobs } from './queue.mjs'

// Downloads the missing tracks of many followed playlists. Creating a job asks
// Apple about the song, so the tracks wait in their own table and move into
// the download queue a batch at a time, in order, also after a restart.
//
// A song missing from several playlists has a row for each of them and is
// downloaded once.

const REFILL_BELOW = 10
const REFILL_TO = 30
const RETRY_MS = 60_000

let feeding = null
let retryTimer = null
let cachedBackfillDb = null
let cachedBackfillState = null

const isActive = (job) => job.status === 'queued' || job.status === 'running'

function invalidateBackfillCache() {
    cachedBackfillState = null
}

export function backfillState() {
    const db = getDb()
    if (cachedBackfillDb === db && cachedBackfillState) {
        return {
            waiting: cachedBackfillState.waiting,
            playlists: { ...cachedBackfillState.playlists },
        }
    }
    const playlists = {}
    const rows = db
        .prepare('SELECT playlist_id AS id, COUNT(*) AS n FROM playlist_backfill GROUP BY playlist_id')
        .all()
    for (const { id, n } of rows) playlists[id] = n
    const { waiting } = db
        .prepare('SELECT COUNT(DISTINCT song_id) AS waiting FROM playlist_backfill')
        .get()
    cachedBackfillDb = db
    cachedBackfillState = { waiting, playlists }
    return { waiting, playlists: { ...playlists } }
}

const emitState = () => {
    invalidateBackfillCache()
    emitEvent('playlist-following.backfill', backfillState())
}

// What downloading the missing tracks of these playlists comes down to, from
// the track lists of the last sync.
async function plan(ids) {
    const index = await scanLibraryOnce()
    const store = await readPlaylistsStore()

    // Song ids and ISRCs that are on their way already, each pointing at the
    // id the song is queued under. Playlists can hold one recording under
    // different ids.
    const queuedAs = new Map()
    const remember = (songId, ...keys) => {
        for (const key of keys) if (key && !queuedAs.has(key)) queuedAs.set(key, songId)
    }
    for (const job of listJobs()) {
        if (job.kind === 'song' && isActive(job)) {
            remember(job.songId, job.songId, job.requestedSongId, job.isrc)
        }
    }
    const waiting = new Set()
    for (const row of getDb().prepare('SELECT song_id, isrc FROM playlist_backfill').all()) {
        waiting.add(row.song_id)
        remember(row.song_id, row.song_id, row.isrc)
    }

    const rows = []
    const added = new Set()
    const alreadyQueued = new Set()
    let notSynced = 0
    for (const id of new Set(ids)) {
        const playlist = store.playlists[id]
        if (!playlist) continue
        const tracks = playlist.trackIndex.filter((t) => t.downloadable)
        // Without a finished sync there is no usable track list.
        if (!playlist.lastCheckedAt || tracks.some((t) => !t.catalogId)) notSynced += 1
        for (const track of tracks) {
            if (!track.catalogId || findRecording(index, track).file) continue
            const songId = queuedAs.get(track.catalogId) || queuedAs.get(track.isrc) || track.catalogId
            const isQueued = queuedAs.has(songId) && !added.has(songId)
            if (isQueued) alreadyQueued.add(songId)
            else added.add(songId)
            remember(songId, track.catalogId, track.isrc)
            if (isQueued && !waiting.has(songId)) continue
            rows.push({ songId, isrc: track.isrc, playlist, track })
        }
        // Hundreds of long playlists take a while to look up.
        await new Promise(setImmediate)
    }
    return { rows, summary: { tracks: added.size, alreadyQueued: alreadyQueued.size, notSynced } }
}

export async function previewBackfill(ids) {
    return (await plan(ids)).summary
}

export async function startBackfill(ids, { quality = null } = {}) {
    const { rows, summary } = await plan(ids)
    inTransaction((db) => {
        const insert = db.prepare(
            `INSERT OR IGNORE INTO playlist_backfill (song_id, playlist_id, isrc, payload)
             VALUES (?, ?, ?, ?)`,
        )
        for (const { songId, isrc, playlist, track } of rows) {
            const payload = {
                storefront: playlist.storefront,
                quality,
                playlistName: playlist.name,
                trackName: track.name,
                artistName: track.artistName,
            }
            insert.run(songId, playlist.id, isrc || null, JSON.stringify(payload))
        }
    })
    emitState()
    feedQueue()
    return summary
}

// Only tracks added from now on: what is on the playlists today counts as
// seen, and tracks of theirs that did not reach the queue yet are let go.
export async function keepFutureOnly(ids) {
    const playlists = await markTracksSeen(ids)
    forgetPlaylists(ids)
    return { playlists }
}

function forgetPlaylists(ids) {
    const remove = getDb().prepare('DELETE FROM playlist_backfill WHERE playlist_id = ?')
    let removed = 0
    for (const id of ids) removed += Number(remove.run(String(id)).changes)
    if (removed > 0) emitState()
}

// Resolves once no track of the backlog can turn into a job any more.
export async function clearBackfill() {
    const { waiting } = backfillState()
    getDb().exec('DELETE FROM playlist_backfill')
    invalidateBackfillCache()
    if (waiting > 0) emitState()
    await feeding
    return waiting
}

export function feedQueue() {
    if (retryTimer) return feeding
    feeding ||= runInLane('batch', fillQueue)
        .catch((err) => console.error('playlist backfill failed:', err.message))
        .finally(() => {
            feeding = null
        })
    return feeding
}

async function fillQueue() {
    const queued = () => listJobs().filter((job) => job.status === 'queued').length
    if (queued() >= REFILL_BELOW) return
    const next = getDb().prepare(
        'SELECT song_id, playlist_id, payload FROM playlist_backfill ORDER BY rowid LIMIT 1',
    )
    const done = getDb().prepare('DELETE FROM playlist_backfill WHERE song_id = ?')
    let moved = 0
    // A library move holds the queue; it renames the folders enqueueing looks at.
    const stopped = () => getQueueState().paused || getQueueState().held
    while (!stopped() && queued() < REFILL_TO) {
        const row = next.get()
        if (!row) break
        const { storefront, quality, ...names } = JSON.parse(row.payload)
        try {
            await enqueueSong({
                songId: row.song_id,
                storefront,
                quality,
                followedPlaylistId: row.playlist_id,
            })
        } catch (err) {
            if (failedServiceOf(err)) {
                // Apple is not answering; the track keeps its place.
                console.error('playlist backfill waits:', err.message)
                retryTimer = setTimeout(() => {
                    retryTimer = null
                    feedQueue()
                }, RETRY_MS)
                retryTimer.unref?.()
                break
            }
            if (err.code !== 'ALREADY_IN_LIBRARY') {
                emitEvent('playlist-following.download', {
                    playlistId: row.playlist_id,
                    ...names,
                    error: err.message || 'Failed to queue track',
                })
            }
        }
        done.run(row.song_id)
        invalidateBackfillCache()
        moved += 1
    }
    if (moved > 0) emitState()
}

export function startPlaylistBackfill() {
    onEvent(({ type, data }) => {
        if (type === 'queue.state' || (type === 'job.update' && !isActive(data))) feedQueue()
        else if (type === 'playlist-following.updated' && data.followed === false) {
            forgetPlaylists([data.playlistId])
        }
    })
    feedQueue()
}
