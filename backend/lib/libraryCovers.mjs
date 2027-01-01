import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { AUDIO_RE } from './libraryIndex.mjs'

const execFileAsync = promisify(execFile)

const CACHE_DIR = path.join(process.env.AMDL_CONFIG_DIR || '/config', 'covers')
const PICTURE_RE = /^(cover|folder|front|album)\.(jpe?g|png|webp)$/i
const MAX_RUNNING = 3

export const COVER_SIZES = [100, 300]

const inFlight = new Map()
const waiting = []
let running = 0

async function withSlot(fn) {
  if (running >= MAX_RUNNING) await new Promise((resolve) => waiting.push(resolve))
  running += 1
  try {
    return await fn()
  } finally {
    running -= 1
    waiting.shift()?.()
  }
}

// An album's picture: the image in its folder, else the one inside its first
// track, which can be a disc folder down.
async function pictureIn(dir, deeper = true) {
  const entries = (await fsp.readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))
  const image = entries.find((e) => e.isFile() && PICTURE_RE.test(e.name))
  const found = image || entries.find((e) => e.isFile() && AUDIO_RE.test(e.name))
  if (found) return path.join(dir, found.name)
  if (!deeper) return null
  for (const entry of entries) {
    const inside = entry.isDirectory() && (await pictureIn(path.join(dir, entry.name), false))
    if (inside) return inside
  }
  return null
}

// A small square jpeg of the cover of an album folder or a track, kept on disk.
// Null when there is no picture.
export async function libraryCover(abs, size) {
  const stat = await fsp.stat(abs).catch(() => null)
  const source = stat?.isDirectory() ? await pictureIn(abs) : stat?.isFile() && AUDIO_RE.test(abs) ? abs : null
  if (!source) return null
  const { mtimeMs, size: bytes } = await fsp.stat(source)
  const key = crypto.createHash('sha1').update(`${source}|${mtimeMs}|${bytes}|${size}`).digest('hex')
  const file = path.join(CACHE_DIR, `${key}.jpg`)
  const kept = await fsp.readFile(file).catch(() => null)
  // An empty file remembers that the track has no picture.
  if (kept) return kept.length ? { key, data: kept } : null
  if (!inFlight.has(key)) {
    inFlight.set(
      key,
      withSlot(() => draw(source, size, file)).finally(() => inFlight.delete(key)),
    )
  }
  const data = await inFlight.get(key)
  return data.length ? { key, data } : null
}

async function draw(source, size, file) {
  const filter = `scale=${size}:${size}:force_original_aspect_ratio=increase,crop=${size}:${size}`
  let data = Buffer.alloc(0)
  try {
    const { stdout } = await execFileAsync(
      'ffmpeg',
      ['-v', 'error', '-i', source, '-map', '0:v:0', '-frames:v', '1', '-vf', filter, '-q:v', '4', '-f', 'mjpeg', 'pipe:1'],
      { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024, timeout: 15_000 },
    )
    data = stdout
  } catch (err) {
    // Only ffmpeg saying no is an answer worth keeping.
    if (typeof err.code !== 'number') throw err
  }
  await fsp.mkdir(CACHE_DIR, { recursive: true })
  const part = `${file}.${crypto.randomUUID()}.part`
  await fsp.writeFile(part, data)
  await fsp.rename(part, file)
  return data
}
