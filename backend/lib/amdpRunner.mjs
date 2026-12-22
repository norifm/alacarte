import { execFile, spawn } from 'node:child_process'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { amdpNameCharLimit } from './libraryMatchKey.mjs'

const CONFIG_DIR = process.env.AMDL_CONFIG_DIR || '/config'
const AMDP_CONFIG = path.join(CONFIG_DIR, 'amdp-config.yaml')

const WRAPPER_HOST = process.env.AMDL_WRAPPER_HOST || '127.0.0.1'
const WRAPPER_DECRYPT_PORT = process.env.AMDL_WRAPPER_DECRYPT_PORT || '10020'
const WRAPPER_M3U8_PORT = process.env.AMDL_WRAPPER_M3U8_PORT || '20020'

function emitYaml(obj) {
  const lines = []
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') {
      lines.push(`${k}: ${JSON.stringify(v)}`)
    } else if (typeof v === 'boolean' || typeof v === 'number') {
      lines.push(`${k}: ${v}`)
    } else if (v == null) {
      lines.push(`${k}: ""`)
    } else {
      lines.push(`${k}: ${JSON.stringify(String(v))}`)
    }
  }
  return lines.join('\n') + '\n'
}

export async function writeAmdpConfig({
  settings,
  mediaUserToken,
  stagingRoot,
}) {
  const lyricsEnabled = Boolean(settings.downloadLyrics && mediaUserToken)
  const lrcFormat = settings.lyricsFormat === 'both' ? 'ttml' : (settings.lyricsFormat || 'lrc')
  const cfg = {
    'media-user-token': mediaUserToken || '',
    'authorization-token': '',
    language: settings.language || '',
    // Apple serves the line version here when a song has no word timing. lrc
    // stays on lyrics, amdp would turn word timing into per-word stamps.
    'lrc-type': lrcFormat === 'ttml' ? 'syllable-lyrics' : 'lyrics',
    'lrc-format': lrcFormat,
    'embed-lrc': lyricsEnabled,
    'save-lrc-file': lyricsEnabled,
    'save-artist-cover': false,
    'save-animated-artwork': false,
    'emby-animated-artwork': false,
    'embed-cover': true,
    'cover-size': settings.coverSize || '1400x1400',
    'cover-format': 'jpg',
    'alac-save-folder': stagingRoot,
    'atmos-save-folder': stagingRoot,
    'aac-save-folder': stagingRoot,
    'mv-save-folder': stagingRoot,
    'max-memory-limit': 256,
    // Without this amdp waits for Enter after a failed pass; with stdin closed
    // that returns immediately and it re-runs the whole pass forever (#19).
    'exit-on-error': true,
    'decrypt-m3u8-port': `${WRAPPER_HOST}:${WRAPPER_DECRYPT_PORT}`,
    'get-m3u8-port': `${WRAPPER_HOST}:${WRAPPER_M3U8_PORT}`,
    'get-m3u8-from-device': true,
    'get-m3u8-mode': 'hires',
    'aac-type': 'aac-lc',
    'alac-max': 192000,
    // Some ALAC escape frames lack the END tag and ffmpeg drops them, cutting
    // out audio in the m4a and the converted flac (#37).
    'alac-fix': true,
    'atmos-max': 2768,
    // amdp counts characters, the filesystem counts bytes. Short enough
    // that staging never fails; alacarte restores the full names on import.
    'limit-max': amdpNameCharLimit(),
    'album-folder-format': '{AlbumName}',
    'playlist-folder-format': '{PlaylistName}',
    'song-file-format': '{SongNumer}. {SongName}',
    'artist-folder-format': '{ArtistName}',
    'explicit-choice': '[E]',
    'clean-choice': '[C]',
    'apple-master-choice': '[M]',
    // Tag playlist tracks with their real album, album artist and track
    // number rather than the playlist's, so they import into album folders.
    'use-songinfo-for-playlist': true,
    'dl-albumcover-for-playlist': false,
    'mv-audio-type': 'atmos',
    'mv-max': 2160,
    storefront: settings.storefront || 'us',
    'convert-after-download': false,
    'convert-format': 'flac',
    'convert-keep-original': false,
    'convert-skip-if-source-matches': true,
    'ffmpeg-path': 'ffmpeg',
    'convert-extra-args': '',
    'convert-with-metadata': true,
    'convert-warn-lossy-to-lossless': true,
    'convert-skip-lossy-to-lossless': true,
    'convert-check-bad-alac': false,
    'convert-delete-bad-alac': false,
  }
  const configPath = path.join(stagingRoot, 'config.yaml')
  await fsp.writeFile(configPath, emitYaml(cfg), { mode: 0o600 })
  return configPath
}

export function spawnAmdp({ args, cwd, onLine, signal }) {
  const child = spawn('apple-music-dl', args, {
    cwd: cwd || path.dirname(AMDP_CONFIG),
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
    signal,
  })
  let stdoutBuf = ''
  let stderrBuf = ''
  let stdoutPending = ''
  let stderrPending = ''

  const emitLine = (raw, which) => {
    const line = stripAnsi(raw).trim()
    if (!line) return
    try {
      onLine?.({ line, which })
    } catch (err) {
      console.error('amdp onLine handler threw', err)
    }
  }

  const handle = (chunk, which) => {
    const s = chunk.toString()
    if (which === 'stdout') stdoutBuf += s
    else stderrBuf += s

    // Treat both \n and \r as line terminators so schollz/progressbar updates
    // (which use bare \r) become individual lines for the parser.
    let pending = which === 'stdout' ? stdoutPending + s : stderrPending + s
    const parts = pending.split(/\r\n|\n|\r/)
    const tail = parts.pop() ?? ''
    for (const part of parts) emitLine(part, which)
    if (which === 'stdout') stdoutPending = tail
    else stderrPending = tail
  }

  child.stdout.on('data', (c) => handle(c, 'stdout'))
  child.stderr.on('data', (c) => handle(c, 'stderr'))
  child.stdout.on('end', () => {
    if (stdoutPending) {
      emitLine(stdoutPending, 'stdout')
      stdoutPending = ''
    }
  })
  child.stderr.on('end', () => {
    if (stderrPending) {
      emitLine(stderrPending, 'stderr')
      stderrPending = ''
    }
  })

  const waitExit = new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code, sig) =>
      resolve({ code, signal: sig, stdout: stdoutBuf, stderr: stderrBuf }),
    )
  })
  return { child, waitExit }
}

export function stripAnsi(s) {
  return s.replace(
    // eslint-disable-next-line no-control-regex
    /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-PRZcf-ntqry=><]/g,
    '',
  )
}

export const AMDP_CONFIG_PATH = AMDP_CONFIG

const execFileAsync = promisify(execFile)

const MP4BOX_CACHE_TTL_MS = 10 * 60 * 1000
let mp4BoxCache = null // { binPath, mtimeNs, size, ino, at, result }
let mp4BoxInFlight = null

async function locateMp4Box() {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean)
  for (const dir of dirs) {
    const candidate = path.join(dir, 'MP4Box')
    try {
      const st = await fsp.stat(candidate, { bigint: true })
      if (!st.isFile()) continue
      await fsp.access(candidate, 0o1) // X_OK
      return { binPath: candidate, mtimeNs: st.mtimeNs, size: st.size, ino: st.ino }
    } catch {}
  }
  return null
}

// amdp needs MP4Box to finalize files. Shared by the job preflight and the
// health page so both judge it the same way. Positive probes are cached
// against the executable's stat metadata so health polls do not spawn a
// subprocess every 15 seconds while binary replacements are seen at once.
export async function probeMp4Box() {
  const located = await locateMp4Box()
  if (
    located &&
    mp4BoxCache &&
    mp4BoxCache.result.ok &&
    mp4BoxCache.binPath === located.binPath &&
    mp4BoxCache.mtimeNs === located.mtimeNs &&
    mp4BoxCache.size === located.size &&
    mp4BoxCache.ino === located.ino &&
    Date.now() - mp4BoxCache.at < MP4BOX_CACHE_TTL_MS
  ) {
    return mp4BoxCache.result
  }
  if (mp4BoxInFlight) return mp4BoxInFlight
  const run = (async () => {
    let result
    try {
      const { stdout, stderr } = await execFileAsync('MP4Box', ['-version'], { timeout: 2500 })
      if (/GPAC version/i.test(`${stdout}\n${stderr}`)) result = { ok: true, error: null }
      else result = { ok: false, error: 'unexpected MP4Box -version output' }
    } catch (err) {
      if (err.code === 'ENOENT') result = { ok: false, error: 'executable not found in PATH' }
      // MP4Box -version exits non-zero on some builds while still printing it
      else if (/GPAC version/i.test(`${err.stdout || ''}\n${err.stderr || ''}`)) {
        result = { ok: true, error: null }
      } else {
        result = {
          ok: false,
          error: `exit ${err.code ?? 'unknown'}${err.signal ? ` (${err.signal})` : ''}`,
        }
      }
    }
    if (result.ok && located) {
      mp4BoxCache = { ...located, at: Date.now(), result }
    } else {
      mp4BoxCache = null
    }
    return result
  })().finally(() => {
    if (mp4BoxInFlight === run) mp4BoxInFlight = null
  })
  mp4BoxInFlight = run
  return run
}
