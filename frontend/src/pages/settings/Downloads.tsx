import { useTranslation } from 'react-i18next'

import type { PublicSettings } from '../../api/client'
import type { PageProps } from './pages'
import { Group, SelectRow, SwitchRow, VersionsRow } from './rows'

const QUALITY_OPTIONS: Array<{ value: PublicSettings['quality']; labelKey: string }> = [
  { value: 'flac', labelKey: 'settings.qualityFlac' },
  { value: 'alac', labelKey: 'settings.qualityAlac' },
  { value: 'atmos', labelKey: 'settings.qualityAtmos' },
  { value: 'aac', labelKey: 'settings.qualityAac' },
]

const AUTO_DOWNLOAD_FREQUENCY_OPTIONS: Array<{
  value: PublicSettings['autoDownloadCheckFrequency']
  labelKey: string
}> = [
  { value: 'auto', labelKey: 'settings.frequencyAuto' },
  { value: '1h', labelKey: 'settings.frequencyHourly' },
  { value: '6h', labelKey: 'settings.frequency6h' },
  { value: '12h', labelKey: 'settings.frequency12h' },
  { value: 'daily', labelKey: 'settings.frequencyDaily' },
  { value: 'weekly', labelKey: 'settings.frequencyWeekly' },
]

// The row names the choice, the menu also says which one is recommended.
const brief = (label: string) => label.replace(/\s*[(（].*$/, '')

export function DownloadsPage({ settings, update }: PageProps) {
  const { t } = useTranslation()
  return (
    <>
      <Group title={t('settings.quality')}>
        <SelectRow
          label={t('settings.quality')}
          value={settings.quality}
          options={QUALITY_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
          onChange={(quality) => update({ quality })}
        />
        <SwitchRow
          label={t('settings.askQualityBeforeManual')}
          checked={settings.promptForDownloadQuality}
          onChange={(promptForDownloadQuality) => update({ promptForDownloadQuality })}
        />
        <SelectRow
          label={t('settings.coverSize')}
          value={settings.coverSize}
          options={[
            { value: '1400x1400', label: t('settings.coverSize1400') },
            { value: '2000x2000', label: t('settings.coverSize2000') },
            { value: '3000x3000', label: t('settings.coverSize3000') },
            { value: '5000x5000', label: t('settings.coverSize5000') },
          ].map((o) => ({ ...o, short: brief(o.label) }))}
          onChange={(coverSize) => update({ coverSize })}
        />
      </Group>
      <Group title={t('settings.cardLyrics')}>
        <SwitchRow
          label={t('settings.downloadLyrics')}
          checked={settings.downloadLyrics}
          disabled={!settings.hasMediaUserToken}
          onChange={(downloadLyrics) => update({ downloadLyrics })}
        />
        <SelectRow
          under
          label={t('settings.lyricsFormat')}
          value={settings.lyricsFormat}
          disabled={!settings.downloadLyrics}
          options={[
            { value: 'lrc', label: t('settings.lyricsFormatLrc'), short: 'LRC' },
            { value: 'ttml', label: t('settings.lyricsFormatTtml'), short: 'TTML' },
            { value: 'both', label: t('settings.lyricsFormatBoth'), short: 'LRC + TTML' },
          ]}
          onChange={(lyricsFormat) => update({ lyricsFormat })}
        />
      </Group>
      <Group title={t('settings.cardOtherVersions')}>
        <SwitchRow
          label={t('settings.showOtherVersionOptions')}
          checked={settings.versionOptionsEnabled}
          onChange={(versionOptionsEnabled) => update({ versionOptionsEnabled })}
        />
        {settings.versionOptionsEnabled && (
          <VersionsRow value={settings.versionOptions} onChange={(versionOptions) => update({ versionOptions })} />
        )}
      </Group>
      <Group title={t('settings.cardAutoDownloads')}>
        <SwitchRow
          label={t('settings.enableAutoDownloads')}
          checked={settings.autoDownloadsEnabled}
          onChange={(autoDownloadsEnabled) => update({ autoDownloadsEnabled })}
        />
        <SelectRow
          under
          label={t('settings.checkFrequency')}
          value={settings.autoDownloadCheckFrequency}
          options={AUTO_DOWNLOAD_FREQUENCY_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey), short: brief(t(o.labelKey)) }))}
          onChange={(autoDownloadCheckFrequency) => update({ autoDownloadCheckFrequency })}
        />
      </Group>
    </>
  )
}
