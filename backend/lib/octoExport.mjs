import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import { getMusicRoot } from './libraryIndex.mjs'

// Unset keeps older installations where alacarte's entire library is staging.
export const octoRoot = process.env.AMDL_OCTO_PATH || null

export async function checkOctoRoot() {
  if (!octoRoot || !path.isAbsolute(octoRoot)) throw new Error('AMDL_OCTO_PATH must be an absolute path')
  const [library, output] = await Promise.all([fs.realpath(getMusicRoot()), fs.realpath(octoRoot)])
  const [a, b] = await Promise.all([fs.stat(library), fs.stat(output)])
  // Two container mounts can refer to the same host directory.
  if ((a.dev === b.dev && a.ino === b.ino) ||
      output.startsWith(library + path.sep) || library.startsWith(output + path.sep)) {
    throw new Error('AMDL_OCTO_PATH must be separate from the music library')
  }
  if (!b.isDirectory()) throw new Error('AMDL_OCTO_PATH must be a directory')
  await fs.access(output, fs.constants.W_OK)
}

// octo-fiesta deletes the file after reading it. Never return the library
// original or a hard link, even when the recording is already owned.
export async function exportForOcto(source) {
  await checkOctoRoot()
  const name = 'octo-' + randomUUID() + path.extname(source)
  await fs.copyFile(source, path.join(octoRoot, name), fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
  return name
}

// A client may disconnect while the queue is still downloading.
export async function sweepOctoExports(maxAgeMs) {
  if (!octoRoot) return
  await checkOctoRoot()
  for (const name of await fs.readdir(octoRoot)) {
    if (!/^octo-[0-9a-f-]{36}\.(flac|m4a|mp3|ogg|opus)$/i.test(name)) continue
    const file = path.join(octoRoot, name)
    const stat = await fs.lstat(file).catch(() => null)
    if (stat?.isFile() && Date.now() - stat.ctimeMs > maxAgeMs) await fs.rm(file, { force: true })
  }
}
