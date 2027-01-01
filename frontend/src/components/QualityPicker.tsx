import { useTranslation } from 'react-i18next'

import type { QualityPreference } from '../api/client'
import { cx } from '../lib/cx'
import { ChoiceRow } from './ChoiceRow'

export const QUALITY_OPTIONS: Array<{ value: QualityPreference; labelKey: string; hintKey: string }> = [
  { value: 'flac', labelKey: 'qualityPicker.flacLabel', hintKey: 'qualityPicker.flacHint' },
  { value: 'alac', labelKey: 'qualityPicker.alacLabel', hintKey: 'qualityPicker.alacHint' },
  { value: 'atmos', labelKey: 'qualityPicker.atmosLabel', hintKey: 'qualityPicker.atmosHint' },
  { value: 'aac', labelKey: 'qualityPicker.aacLabel', hintKey: 'qualityPicker.aacHint' },
]

type Props = {
  value: QualityPreference
  onChange: (value: QualityPreference) => void
  className?: string
}

export function QualityPicker({ value, onChange, className }: Props) {
  const { t } = useTranslation()
  return (
    <ChoiceRow className={cx('choice-list', className)} role="radiogroup" aria-label={t('qualityPicker.ariaLabel')}>
      {QUALITY_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cx('choice', value === option.value && 'on')}
        >
          <span>{t(option.labelKey)}</span>
          <span>{t(option.hintKey)}</span>
        </button>
      ))}
    </ChoiceRow>
  )
}
