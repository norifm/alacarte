import fsp from 'node:fs/promises'
import path from 'node:path'

import { emitEvent, onEvent } from './eventBus.mjs'
import { getMusicRoot, invalidateLibraryCache, scanLibraryOnce } from './libraryIndex.mjs'
import { findRecording } from './recordingMatch.mjs'
import { sanitizeSegment } from './folderLayout.mjs'
import { groupOf } from './qualityGroups.mjs'
import { writePlaylistM3U } from './playlistExport.mjs'

const CONFIG_DIR = process.env.AMDL_CONFIG_DIR || '/config'
const PLAYLISTS_FILE = path.join(CONFIG_DIR, 'followed-playlists.json')

const EMPTY_STORE = {
    version: 1,
    playlists: {},
}

// Mutations do a read-modify-write of the whole store file; serialize them so
// concurrent passes/follows can't clobber each other with stale snapshots.
let _writeChain = Promise.resolve()
function serialize(operation) {
    const run = _writeChain.then(operation, operation)
    _writeChain = run.then(
        () => undefined,
        () => undefined,
    )
    return run
}

let playlistsCache = null // { mtimeNs, size, ino, store }

function clonePlaylistsStore(store) {
    const playlists = {}
    for (const [k, v] of Object.entries(store.playlists)) {
        playlists[k] = {
            ...v,
            knownTrackIds: [...v.knownTrackIds],
        }
    }
    return { ...store, playlists }
}

export async function readPlaylistsStore() {
    try {
        const st = await fsp.stat(PLAYLISTS_FILE, { bigint: true })
        if (
            playlistsCache &&
            st.mtimeNs === playlistsCache.mtimeNs &&
            st.size === playlistsCache.size &&
            st.ino === playlistsCache.ino
        ) {
            return clonePlaylistsStore(playlistsCache.store)
        }
        const raw = await fsp.readFile(PLAYLISTS_FILE, 'utf8')
        const normalized = normalizeStore(JSON.parse(raw))
        playlistsCache = { mtimeNs: st.mtimeNs, size: st.size, ino: st.ino, store: normalized }
        return clonePlaylistsStore(normalized)
    } catch (err) {
        playlistsCache = null
        if (err?.code !== 'ENOENT') {
            // Keep the corrupt file around for inspection instead of letting
            // the next write silently commit an empty store over it.
            console.error('followed-playlists.json unreadable:', err.message)
            await fsp
                .rename(
                    PLAYLISTS_FILE,
                    `${PLAYLISTS_FILE}.corrupt-${Date.now()}`,
                )
                .catch(() => null)
        }
        return normalizeStore({})
    }
}

async function writePlaylistsStore(next) {
    const normalized = normalizeStore(next)
    const tmpFile = `${PLAYLISTS_FILE}.tmp`
    await fsp.writeFile(tmpFile, JSON.stringify(normalized, null, 2), {
        mode: 0o600,
    })
    await fsp.rename(tmpFile, PLAYLISTS_FILE)
    const st = await fsp.stat(PLAYLISTS_FILE, { bigint: true }).catch(() => null)
    playlistsCache = st
        ? { mtimeNs: st.mtimeNs, size: st.size, ino: st.ino, store: normalized }
        : null
    return normalized
}

export async function listFollowedPlaylists() {
    const store = await readPlaylistsStore()
    const playlists = Object.values(store.playlists).map(projectPlaylist)
    playlists.sort((a, b) => a.name.localeCompare(b.name))
    return playlists
}

// Accepts the primary id, a library playlist id, or a catalog playlist id.
export async function getFollowedPlaylistByAnyId(id) {
    const store = await readPlaylistsStore()
    const target = String(id || '').trim()
    if (!target) return null
    const record =
        store.playlists[target] ||
        Object.values(store.playlists).find(
            (p) => p.libraryId === target || p.catalogId === target,
        )
    return record ? projectPlaylist(record) : null
}

export async function getFollowedPlaylistRecord(id) {
    const store = await readPlaylistsStore()
    return store.playlists[String(id || '').trim()] || null
}

export async function createFollowedPlaylist(record) {
    return serialize(async () => {
        const store = await readPlaylistsStore()
        const normalized = normalizePlaylistRecord(record)
        if (!normalized.id) {
            const err = new Error('playlist id required')
            err.statusCode = 400
            throw err
        }
        store.playlists[normalized.id] = normalized
        await writePlaylistsStore(store)
        return normalized
    })
}

// `patch` may be a function of the current record, for changes that build on
// what a concurrent sync or finished download just stored.
export async function updateFollowedPlaylist(id, patchOrFn) {
    return serialize(async () => {
        const store = await readPlaylistsStore()
        const current = store.playlists[id]
        if (!current) return null
        const patch = typeof patchOrFn === 'function' ? patchOrFn(current) : patchOrFn
        store.playlists[id] = normalizePlaylistRecord({
            ...current,
            ...patch,
            id: current.id,
            libraryId:
                patch.libraryId !== undefined
                    ? patch.libraryId
                    : current.libraryId,
            catalogId:
                patch.catalogId !== undefined
                    ? patch.catalogId
                    : current.catalogId,
            updatedAt: Date.now(),
        })
        await writePlaylistsStore(store)
        return store.playlists[id]
    })
}

// Every track known today counts as seen, so a sync only queues later additions.
export async function markTracksSeen(ids) {
    return serialize(async () => {
        const store = await readPlaylistsStore()
        const records = [...new Set(ids)].map((id) => store.playlists[id]).filter(Boolean)
        for (const record of records) {
            record.knownTrackIds.push(...record.trackIndex.map((t) => t.id))
        }
        await writePlaylistsStore(store)
        return records.length
    })
}

export async function unfollowPlaylist(id) {
    return serialize(async () => {
        const store = await readPlaylistsStore()
        const existed = Boolean(store.playlists[id])
        delete store.playlists[id]
        await writePlaylistsStore(store)
        if (existed) {
            emitEvent('playlist-following.updated', {
                playlistId: id,
                followed: false,
            })
        }
        return { ok: true, existed }
    })
}

export function projectPlaylist(playlist) {
    const total = playlist.totalTrackCount || 0
    const missing = playlist.missingTrackCount || 0
    const downloadableTotal = Math.max(
        0,
        total - (playlist.undownloadableTrackCount || 0),
    )
    const { trackIndex, ...projected } = playlist
    return {
        ...projected,
        totalTrackCount: total,
        missingTrackCount: missing,
        undownloadableTrackCount: playlist.undownloadableTrackCount || 0,
        downloadableTrackCount: downloadableTotal,
        fullyDownloaded:
            downloadableTotal > 0 &&
            missing === 0 &&
            Boolean(playlist.lastCheckedAt),
    }
}

// Rebuild the m3u8 export for a followed playlist from the tracks that are
// actually on disk, in playlist order, so Plexamp/Navidrome/Jellyfin see the
// same playlist. No-op until at least one track has landed in the library;
// a previously written export is removed when no tracks remain on disk.
export async function rebuildFollowedPlaylistM3u(record) {
    if (!record || !Array.isArray(record.trackIndex)) return null
    if (record.trackIndex.length === 0) return null
    const index = await scanLibraryOnce()
    const musicRoot = getMusicRoot()
    const absPaths = []
    for (const track of record.trackIndex) {
        const { file } = findRecording(index, track)
        if (file) absPaths.push(path.join(musicRoot, file.rel))
    }
    if (absPaths.length === 0) {
        const base = sanitizeSegment(record.name || 'Playlist')
        const stale = path.join(musicRoot, 'Playlists', `${base}.m3u8`)
        await fsp.unlink(stale).catch(() => null)
        return null
    }
    return writePlaylistM3U({
        playlistName: record.name,
        playlistId: record.catalogId,
        libraryPlaylistId: record.libraryId,
        tracks: absPaths,
        artworkTemplate: record.artworkTemplate,
        reuseArtwork: true,
    })
}

// Brings the missing count and the m3u8 export of a playlist in line with the
// library. Both come from the same lookup: a track is either in the export or
// counted as missing.
export async function refreshFollowedPlaylist(id) {
    const index = await scanLibraryOnce()
    let ambiguous = 0
    const record = await updateFollowedPlaylist(id, (current) => {
        let missing = 0
        ambiguous = 0
        for (const track of current.trackIndex) {
            const match = findRecording(index, track)
            if (match.file || !track.downloadable) continue
            missing += 1
            if (match.ambiguous) ambiguous += 1
        }
        // Records from before tracks carried `downloadable` count them all.
        const downloadable = current.totalTrackCount - current.undownloadableTrackCount
        return { missingTrackCount: Math.min(missing, Math.max(0, downloadable)) }
    })
    if (!record) return null
    if (ambiguous > 0) {
        console.log(
            `[playlist ${record.name}] ${ambiguous} missing track(s) share a title with files by other artists, which are not linked`,
        )
    }
    const playlistPath = await rebuildFollowedPlaylistM3u(record)
    return { record, playlistPath }
}

function normalizeStore(parsed) {
    const playlists = {}
    for (const [id, playlist] of Object.entries(parsed?.playlists || {})) {
        const normalized = normalizePlaylistRecord({ ...playlist, id })
        if (normalized.id) playlists[normalized.id] = normalized
    }
    return {
        ...EMPTY_STORE,
        ...parsed,
        version: 1,
        playlists,
    }
}

function normalizePlaylistRecord(playlist) {
    const libraryId = playlist?.libraryId ? String(playlist.libraryId) : null
    const catalogId = playlist?.catalogId ? String(playlist.catalogId) : null
    const id = String(playlist?.id || libraryId || catalogId || '').trim()
    return {
        id,
        libraryId,
        catalogId,
        name: String(playlist?.name || 'Untitled playlist'),
        curatorName: String(playlist?.curatorName || 'Apple Music'),
        description: String(playlist?.description || ''),
        artworkTemplate: playlist?.artworkTemplate || null,
        artworkColor: playlist?.artworkColor || null,
        isUserCreated: Boolean(playlist?.isUserCreated),
        storefront: String(playlist?.storefront || 'us'),
        knownTrackIds: Array.from(
            new Set(
                (Array.isArray(playlist?.knownTrackIds)
                    ? playlist.knownTrackIds
                    : []
                ).map(String),
            ),
        ),
        lastCheckedAt: Number(playlist?.lastCheckedAt || 0),
        followedAt: Number(playlist?.followedAt || Date.now()),
        updatedAt: Number(playlist?.updatedAt || Date.now()),
        trackIndex: (Array.isArray(playlist?.trackIndex) ? playlist.trackIndex : [])
            .slice(0, 5000)
            .map((t) => ({
                id: String(t?.id || ''),
                catalogId: String(t?.catalogId || ''),
                isrc: String(t?.isrc || ''),
                // Library file the download of this song wrote, relative to
                // the music folder.
                file: String(t?.file || ''),
                downloadable: t?.downloadable !== false,
                name: String(t?.name || ''),
                artistName: String(t?.artistName || ''),
                version: String(t?.version || ''),
            }))
            .filter((t) => t.id || t.name),
        totalTrackCount: Number(playlist?.totalTrackCount || 0),
        missingTrackCount: Number(playlist?.missingTrackCount || 0),
        undownloadableTrackCount: Number(
            playlist?.undownloadableTrackCount || 0,
        ),
        lastError: playlist?.lastError || null,
    }
}

// A finished song job refreshes every followed playlist with that song: the
// file it wrote is stored on the track, then the missing count and the m3u8
// export are brought up to date between sync passes.
onEvent(async (evt) => {
    if (!evt || evt.type !== 'job.update') return
    const job = evt.data
    if (!job || job.status !== 'done' || job.kind !== 'song') return
    try {
        // Apple can resolve the requested song to another id on its album.
        const songIds = new Set([job.songId, job.requestedSongId].filter(Boolean))
        const isJobSong = (t) => songIds.has(t.catalogId) || songIds.has(t.id)
        const store = await readPlaylistsStore()
        const affected = Object.values(store.playlists).filter(
            (record) =>
                record.id === job.followedPlaylistId || record.trackIndex.some(isJobSong),
        )
        if (affected.length) invalidateLibraryCache()
        for (const { id } of affected) {
            await updateFollowedPlaylist(id, (current) => ({
                trackIndex: current.trackIndex.map((t) =>
                    isJobSong(t)
                        ? {
                              ...t,
                              version: groupOf(job.quality),
                              file: job.file || t.file,
                              isrc: t.isrc || job.isrc || '',
                          }
                        : t,
                ),
            }))
            const refreshed = await refreshFollowedPlaylist(id)
            if (!refreshed) continue
            emitEvent('playlist-following.updated', {
                playlistId: id,
                missingTrackCount: refreshed.record.missingTrackCount,
                totalTrackCount: refreshed.record.totalTrackCount,
            })
        }
    } catch (err) {
        console.error(
            'Failed to update followed playlist for job',
            job.id,
            err,
        )
    }
})
