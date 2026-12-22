import fsp from 'node:fs/promises'
import path from 'node:path'

import { artworkUrl } from './appleApi.mjs'
import { ensureDir, sanitizeSegment } from './folderLayout.mjs'
import { getMusicRoot, purgePlaylistExportsSharingIds } from './libraryIndex.mjs'


// Header values come from playlist names (user-editable in an Apple Music
// library); a line break in one would add entries to the playlist.
function headerValue(value) {
    return String(value).replace(/[\x00-\x1f\x7f]+/g, ' ').trim()
}

// Shared playlist export writer: m3u8 under <music>/Playlists plus an Apple
// cover image sidecar. Used by full playlist downloads and followed-playlist
// syncs alike so both produce the same file conventions.
export async function writePlaylistM3U({
    playlistName,
    playlistId,
    libraryPlaylistId,
    tracks,
    artworkTemplate,
    reuseArtwork = false,
}) {
    const playlistsDir = path.join(getMusicRoot(), 'Playlists')
    await ensureDir(playlistsDir)
    const base = sanitizeSegment(playlistName || 'Playlist')
    const filePath = path.join(playlistsDir, `${base}.m3u8`)

    await purgePlaylistExportsSharingIds(getMusicRoot(), {
        playlistId,
        libraryPlaylistId,
        keepAbsPath: filePath,
    })

    const lines = ['#EXTM3U', `#PLAYLIST:${headerValue(playlistName || '') || 'Playlist'}`]
    if (playlistId) {
        lines.push(`#ALACARTE_PLAYLIST_ID:${headerValue(playlistId)}`)
    }
    if (libraryPlaylistId) {
        lines.push(`#ALACARTE_LIBRARY_PLAYLIST_ID:${headerValue(libraryPlaylistId)}`)
    }
    for (const absPath of tracks) {
        const rel = path
            .relative(playlistsDir, absPath)
            .split(path.sep)
            .join('/')
        lines.push(rel)
    }
    await fsp.writeFile(filePath, `${lines.join('\n')}\n`, { mode: 0o664 })

    // Frequent rebuilds (followed-playlist syncs) reuse an existing cover
    // instead of re-fetching the artwork on every write.
    let existingCover = null
    if (reuseArtwork) {
        for (const ext of ['.jpg', '.jpeg', '.png', '.webp']) {
            const candidate = path.join(playlistsDir, `${base}${ext}`)
            const stat = await fsp.stat(candidate).catch(() => null)
            if (stat?.isFile()) {
                existingCover = candidate
                break
            }
        }
    }
    if (!existingCover) {
        await unlinkPlaylistImageSidecars(playlistsDir, base)
        if (artworkTemplate) {
            await writePlaylistCoverFromAppleTemplate(
                artworkTemplate,
                path.join(playlistsDir, `${base}.jpg`),
            )
        }
    }
    return filePath
}

// Points the entries of every playlist file at `newPath` where they named
// `oldPath`, e.g. after an upgrade changed the extension.
export async function repointPlaylists(oldPath, newPath) {
    if (oldPath === newPath) return
    const playlistsDir = path.join(getMusicRoot(), 'Playlists')
    const entry = path.relative(playlistsDir, newPath).split(path.sep).join('/')
    for (const name of await fsp.readdir(playlistsDir).catch(() => [])) {
        if (!/\.m3u8$/i.test(name)) continue
        const file = path.join(playlistsDir, name)
        const text = await fsp.readFile(file, 'utf8').catch(() => '')
        const updated = text
            .split('\n')
            .map((line) => {
                const raw = line.replace(/\r$/, '')
                if (!raw || raw.startsWith('#') || path.resolve(playlistsDir, raw) !== oldPath) return line
                return `${entry}${line.slice(raw.length)}`
            })
            .join('\n')
        if (updated === text) continue
        const tmp = path.join(playlistsDir, `.${name}.tmp`)
        await fsp.writeFile(tmp, updated, { mode: 0o664 })
        await fsp.rename(tmp, file)
    }
}

export async function unlinkPlaylistImageSidecars(playlistsDir, base) {
    for (const ext of ['.jpg', '.jpeg', '.png', '.webp']) {
        await fsp.unlink(path.join(playlistsDir, `${base}${ext}`)).catch(() => null)
    }
}

export async function writePlaylistCoverFromAppleTemplate(artworkTemplate, absImagePathHint) {
    const urlStr = artworkUrl(artworkTemplate, 1200)
    if (!urlStr) return
    try {
        const res = await fetch(urlStr, {
            redirect: 'follow',
            headers: { Accept: 'image/*', 'User-Agent': 'alacarte/playlist-artwork' },
            signal: AbortSignal.timeout(30_000),
        })
        if (!res.ok) return
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.length < 500) return
        const dot = absImagePathHint.lastIndexOf('.')
        const basePath = dot > 0 ? absImagePathHint.slice(0, dot) : absImagePathHint
        let dest
        if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
            dest = `${basePath}.jpg`
        } else if (
            buf.length >= 8 &&
            buf[0] === 0x89 &&
            buf[1] === 0x50 &&
            buf[2] === 0x4e &&
            buf[3] === 0x47
        ) {
            dest = `${basePath}.png`
        } else if (buf.length >= 12 && buf.toString('ascii', 8, 12) === 'WEBP') {
            dest = `${basePath}.webp`
        } else {
            return
        }
        await fsp.writeFile(dest, buf, { mode: 0o664 })
    } catch {}
}
