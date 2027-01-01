import type { AudioFormat } from '../api/client'

import i18n from '../i18n'

export function stripYear(title: string | null | undefined): string {
  if (!title) return ''
  return String(title)
    .replace(/\s*[([]\d{4}[)\]]\s*$/, '')
    .trim()
}

export function formatPercent(value: number | null | undefined): string {
  const v = Number.isFinite(value) ? Number(value) : 0
  const clamped = Math.max(0, Math.min(100, Math.round(v)))
  return `${clamped}%`
}

/** A length as it is read aloud: 3:07, 1:04:30. */
export function formatDuration(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return '—'
  const total = Math.floor(ms / 1000)
  const [h, m, s] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
  const seconds = String(s).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${seconds}` : `${m}:${seconds}`
}

/** How long all of `tracks` take, or nothing when one of them doesn't say. */
export function totalDuration(tracks: Array<{ durationMs?: number }>): string | null {
  const lengths = tracks.map((track) => track.durationMs)
  return lengths.length && lengths.every(Boolean) ? formatDuration(lengths.reduce((sum, ms) => sum! + ms!, 0)) : null
}

export function formatRelativeTime(ts: number) {
  const diff = Date.now() - ts
  if (diff < 10_000) return i18n.t('following.relativeJustNow')
  if (diff < 60_000) return i18n.t('following.relativeSecondsAgo', { count: Math.round(diff / 1000) })
  if (diff < 3_600_000) return i18n.t('following.relativeMinutesAgo', { count: Math.round(diff / 60_000) })
  if (diff < 86_400_000) return i18n.t('following.relativeHoursAgo', { count: Math.round(diff / 3_600_000) })
  return i18n.t('following.relativeDaysAgo', { count: Math.round(diff / 86_400_000) })
}

const FORMAT_LABELS: Record<AudioFormat, string> = {
  flac: 'FLAC',
  alac: 'ALAC',
  aac: 'AAC',
  atmos: 'Atmos',
  mp3: 'MP3',
  opus: 'Opus',
  ogg: 'Ogg',
}

export function formatNames(formats: Array<AudioFormat | null | undefined> = []) {
  return formats.flatMap((format) => (format ? [FORMAT_LABELS[format]] : [])).join(', ')
}
