import { normalizeIsrc } from './audioTags.mjs'
import { makeSongKey } from './libraryIndex.mjs'
import { normalizeForMatchKey } from './libraryMatchKey.mjs'

// Which library file is a given Apple song. The playlist export, the missing
// counter and the downloads of followed playlists all ask here, so they agree.

const CREDIT_SPLIT_RE = /\s*[,;&/+]\s*|\s+(?:and|x|with|vs\.?|feat\.?|ft\.?|featuring)\s+/i

// "DJ Sammy & Yanou featuring Do" -> dj sammy, yanou, do
export function creditNames(artist) {
    const text = normalizeForMatchKey(artist)
        .toLowerCase()
        .replace(/[()[\]]/g, ' ')
        .replace(/\s+/g, ' ')
    return new Set(
        text
            .split(CREDIT_SPLIT_RE)
            .map((name) => name.trim())
            .filter(Boolean),
    )
}

function sameNames(a, b) {
    return a.size > 0 && a.size === b.size && [...a].every((name) => b.has(name))
}

function pickVersion(files, wanted) {
    return (
        (wanted && files.find((f) => f.group === wanted)) ||
        files.find((f) => f.group === 'lossless') ||
        files.find((f) => f.group === 'primary') ||
        files[0]
    )
}

/**
 * The file for `track` ({ name, artistName, isrc, file, version }), looked up
 * in this order: the file its own download wrote, its ISRC, artist and title.
 * A title alone never counts, since different artists share titles.
 *
 * Returns { file, ambiguous }: file is an index entry or null; ambiguous means
 * the library only has files with that title that are not known to be this song.
 */
export function findRecording(index, track) {
    const found = (files) => ({ file: pickVersion(files, track.version), ambiguous: false })
    if (!track?.name) return { file: null, ambiguous: false }

    const downloaded = track.file && index.files?.get(track.file)
    if (downloaded) return { file: downloaded, ambiguous: false }

    const isrc = normalizeIsrc(track.isrc)
    const byIsrc = (isrc && index.isrcFiles?.get(isrc)) || []
    if (byIsrc.length) return found(byIsrc)

    const otherIsrc = (f) => Boolean(isrc && f.isrc && f.isrc !== isrc)
    const wanted = creditNames(track.artistName || '')
    const key = track.artistName ? makeSongKey(track.artistName, track.name) : ''
    // The artist part only has to be valid here, the title part is what counts.
    const titleKey = makeSongKey('x', track.name).slice('x::'.length)
    const titled = (titleKey && index.titleFiles?.get(titleKey)) || []

    // Same credited artists. An ISRC that differs does not rule these out:
    // reissues of a recording get new ones.
    const sameArtist = titled.filter(
        (f) => (key && f.songKey === key) || sameNames(wanted, creditNames(f.artist || f.folderArtist)),
    )
    if (sameArtist.length) {
        const agreeing = sameArtist.filter((f) => !otherIsrc(f))
        return found(agreeing.length ? agreeing : sameArtist)
    }

    // Some of the credited artists, e.g. a folder named after the first one.
    const sharedArtist = titled.filter(
        (f) =>
            !otherIsrc(f) &&
            [...creditNames(f.artist || ''), ...creditNames(f.folderArtist)].some((name) => wanted.has(name)),
    )
    if (sharedArtist.length) return found(sharedArtist)

    // An untagged compilation track names no artist at all. Take it when
    // nothing else in the library has the title.
    if (
        titled.length === 1 &&
        !titled[0].artist &&
        /^various artists$/i.test(titled[0].folderArtist) &&
        !otherIsrc(titled[0])
    ) {
        return found(titled)
    }
    return { file: null, ambiguous: titled.length > 0 }
}
