const GROUP_BY_QUALITY = {
  flac: 'lossless',
  alac: 'lossless',
  atmos: 'atmos',
  aac: 'aac',
}

const LABEL_BY_GROUP = {
  lossless: 'ALAC',
  atmos: 'Atmos',
  aac: 'AAC',
}

const SUFFIX_RE = /\s*\((FLAC|ALAC|Atmos|AAC)\)$/i

const FORMAT_BY_EXT = { '.flac': 'flac', '.mp3': 'mp3', '.opus': 'opus', '.ogg': 'ogg' }
const LOSSY_FORMATS = new Set(['aac', 'mp3', 'opus', 'ogg'])

// What a library file really holds. An .m4a can be AAC, ALAC or Atmos, so its
// codec decides; null when that is not known.
export function audioFormat(fileName, codec = null) {
  const ext = /\.[^.]+$/.exec(fileName)?.[0].toLowerCase()
  return ext === '.m4a' ? codec || null : FORMAT_BY_EXT[ext] || null
}

// Atmos is lossy too, but it is a mix of its own, not a worse copy.
export const isLossyFormat = (format) => LOSSY_FORMATS.has(format)
export const isLosslessFormat = (format) => format === 'flac' || format === 'alac'

export function groupOf(quality) {
  return GROUP_BY_QUALITY[quality] || 'lossless'
}

export function variantLabel(group, quality) {
  if (group === 'lossless') return quality === 'flac' ? 'FLAC' : 'ALAC'
  return LABEL_BY_GROUP[group] || null
}

export function applyVariantSuffix(dir, group, quality) {
  const label = variantLabel(group, quality)
  return label ? `${dir} (${label})` : dir
}

export function parseVariantSuffix(basename) {
  const m = SUFFIX_RE.exec(basename)
  if (!m) return null
  const label = m[1].toLowerCase()
  return label === 'atmos' ? 'atmos' : label === 'aac' ? 'aac' : 'lossless'
}
