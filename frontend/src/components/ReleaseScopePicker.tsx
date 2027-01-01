import { useTranslation } from 'react-i18next'

import type { ReleaseScope } from '../api/client'
import { cx } from '../lib/cx'
import { ChoiceRow } from './ChoiceRow'
import i18n from '../i18n'

export const RELEASE_SCOPE_OPTIONS: Array<{ value: ReleaseScope; labelKey: string; hintKey: string }> = [
  { value: 'everything', labelKey: 'releaseScopePicker.everythingLabel', hintKey: 'releaseScopePicker.everythingHint' },
  { value: 'albums', labelKey: 'releaseScopePicker.albumsLabel', hintKey: 'releaseScopePicker.albumsHint' },
  { value: 'singles_eps', labelKey: 'releaseScopePicker.singlesEpsLabel', hintKey: 'releaseScopePicker.singlesEpsHint' },
]

type Props = {
  value: ReleaseScope
  onChange: (value: ReleaseScope) => void
  compact?: boolean
  disabled?: boolean
  className?: string
}

export function ReleaseScopePicker({ value, onChange, compact = false, disabled = false, className }: Props) {
  const { t } = useTranslation()
  return (
    <ChoiceRow
      className={cx(compact ? '-mx-2.5 flex flex-wrap' : 'choice-list', className)}
      role="radiogroup"
      aria-label={t('releaseScopePicker.ariaLabel')}
    >
      {RELEASE_SCOPE_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={cx(compact ? 'chip !h-8 !px-2.5 !text-[13px]' : 'choice', value === option.value && 'on')}
        >
          <span>{t(option.labelKey)}</span>
          {!compact && <span>{t(option.hintKey)}</span>}
        </button>
      ))}
    </ChoiceRow>
  )
}

export function releaseScopeLabel(value: ReleaseScope) {
  const option = RELEASE_SCOPE_OPTIONS.find((option) => option.value === value)
  return i18n.t(option?.labelKey || 'releaseScopePicker.everythingLabel')
}
