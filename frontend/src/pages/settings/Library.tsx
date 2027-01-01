import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { PublicSettings } from '../../api/client'
import { Input } from '../../components/Input'
import { LanguageChipInput, type LanguageOption } from '../../components/LanguageChipInput'
import { pathTemplateError } from '../../lib/pathTemplate'
import { ArtistBackfillRow, LyricsBackfillRow, TagBackfillRow } from './Backfills'
import { LibraryMoveDialog, LibraryMoveRow } from './LibraryMove'
import type { PageProps } from './pages'
import { BlockRow, ChoicesRow, Group, HintSlot, SelectRow, SwitchRow } from './rows'

// Must match backend/lib/metadataLanguage.mjs's LANGUAGE_CATALOG.
const ACCEPTED_LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: 'en', label: 'English' },
  { code: 'zh', label: 'Chinese (Simplified) · 中文' },
  { code: 'zh-hant', label: 'Chinese (Traditional) · 中文（繁體）' },
  { code: 'ja', label: 'Japanese · 日本語' },
  { code: 'ko', label: 'Korean · 한국어' },
  { code: 'es', label: 'Spanish · Español' },
  { code: 'fr', label: 'French · Français' },
]

const NAMING_LANGUAGE_MODE_OPTIONS: Array<{
  value: PublicSettings['namingLanguageMode']
  labelKey: string
}> = [
  { value: 'display', labelKey: 'settings.namingModeDisplay' },
  { value: 'original-if-accepted', labelKey: 'settings.namingModeOriginalIfAccepted' },
  { value: 'dual', labelKey: 'settings.namingModeDual' },
]

export function LibrarySettingsPage({ settings, update, reload, flash }: PageProps) {
  const { t } = useTranslation()
  const [pathDraft, setPathDraft] = useState<string | null>(null)
  const [primaryDraft, setPrimaryDraft] = useState<boolean | null>(null)
  const [moveRequest, setMoveRequest] = useState<{ pathTemplate: string; primaryAlbumArtist: boolean } | null>(null)
  const [moveRunning, setMoveRunning] = useState(false)
  const [moveEpoch, setMoveEpoch] = useState(0)

  const requestMove = (pathTemplate: string, primaryAlbumArtist: boolean) => {
    if (moveRunning) return
    if (pathTemplateError(pathTemplate)) return
    if (pathTemplate === (settings.pathTemplate || '') && primaryAlbumArtist === Boolean(settings.primaryAlbumArtist)) {
      setPathDraft(null)
      setPrimaryDraft(null)
      setMoveRequest(null)
      return
    }
    setMoveRequest({ pathTemplate, primaryAlbumArtist })
  }

  const cancelMove = () => {
    setMoveRequest(null)
    setPathDraft(null)
    setPrimaryDraft(null)
  }

  const pathError = pathDraft === null ? null : pathTemplateError(pathDraft)

  return (
    <>
      <Group title={t('settings.cardFiles')}>
        <ChoicesRow
          label={t('settings.namingConvention')}
          value={settings.namingConvention ?? 'apple'}
          options={[
            { value: 'apple', label: t('settings.namingApple') },
            { value: 'qobuz', label: t('settings.qobuzCompatible') },
          ]}
          onChange={(namingConvention) => update({ namingConvention })}
        />
        <BlockRow>
          <label htmlFor="path-template">{t('settings.pathTemplate')}</label>
          <Input
            id="path-template"
            value={pathDraft ?? settings.pathTemplate ?? ''}
            placeholder="$artist/$album/$track. $title"
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={Boolean(pathError)}
            aria-describedby="path-template-help"
            disabled={moveRunning}
            onChange={(e) => setPathDraft(e.target.value)}
            onBlur={() => {
              const raw = (pathDraft ?? settings.pathTemplate ?? '').trim()
              requestMove(raw, primaryDraft ?? Boolean(settings.primaryAlbumArtist))
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              // The dialog this opens takes the focus, and would take the key too.
              e.preventDefault()
              e.currentTarget.blur()
            }}
          />
          <HintSlot hint={pathError ? { tone: 'error', text: t(`settings.pathTemplateErrors.${pathError}`) } : null} />
          <div id="path-template-help" className="sub">$artist $album $year $disc $track $title</div>
        </BlockRow>
        <SwitchRow
          label={t('settings.primaryAlbumArtist')}
          sub={t('settings.primaryAlbumArtistHelp')}
          checked={primaryDraft ?? Boolean(settings.primaryAlbumArtist)}
          disabled={moveRunning}
          onChange={(next) => {
            setPrimaryDraft(next)
            const raw = (pathDraft ?? settings.pathTemplate ?? '').trim()
            requestMove(raw, next)
          }}
        />
        <SwitchRow
          label={t('settings.stagingInsideLibrary')}
          checked={settings.stagingInsideMusicLibrary}
          onChange={(stagingInsideMusicLibrary) => update({ stagingInsideMusicLibrary })}
        />
        <LibraryMoveRow epoch={moveEpoch} onRunning={setMoveRunning} onSettled={reload} />
      </Group>
      <LibraryMoveDialog
        request={moveRequest}
        onClose={cancelMove}
        onStarted={() => {
          cancelMove()
          setMoveEpoch((n) => n + 1)
          reload()
        }}
      />
      <Group title={t('settings.cardNames')}>
        <SelectRow
          label={t('settings.namingLanguageMode')}
          value={settings.namingLanguageMode}
          options={NAMING_LANGUAGE_MODE_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
          onChange={(namingLanguageMode) => update({ namingLanguageMode })}
        />
        <BlockRow>
          <span>{t('settings.acceptedLanguages')}</span>
          <LanguageChipInput
            label={t('settings.acceptedLanguages')}
            value={settings.acceptedLanguages}
            onChange={(next) => update({ acceptedLanguages: next })}
            options={ACCEPTED_LANGUAGE_OPTIONS}
            placeholder={t('settings.acceptedLanguagesPlaceholder')}
            emptyHint={t('settings.acceptedLanguagesEmpty')}
          />
        </BlockRow>
      </Group>
      <Group title={t('settings.cardLibraryMaintenance')}>
        <TagBackfillRow flash={flash} />
        <LyricsBackfillRow flash={flash} />
        <ArtistBackfillRow flash={flash} />
      </Group>
    </>
  )
}
