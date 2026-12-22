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
