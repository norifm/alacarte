import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react'
import {
  WarningCircle as AlertCircle,
  NavArrowDown as ChevronDown,
  NavArrowRight as ChevronRight,
  NavArrowUp as ChevronUp,
  Copy,
  QuoteMessage as MicVocal,
  Label as Tags,
  Community as Users,
} from 'iconoir-react'
import { motion, AnimatePresence } from 'framer-motion'
import { useTranslation } from 'react-i18next'

import {
  api,
  type AppleStatus,
  type ArtistBackfillStatus,
  type LyricsBackfillStatus,
  type LibraryMovePreview,
  type LibraryMoveStatus,
  type PublicSettings,
  type TagBackfillStatus,
} from '../api/client'
import { setAppSettingsCache } from '../hooks/useAppSettings'
import { useEventStream } from '../hooks/useEventStream'
import { useWaitLabel } from '../hooks/useWaitLabel'
import i18n, { SUPPORTED_LANGUAGES, LANGUAGE_NATIVE_LABELS } from '../i18n'

import { Badge } from '../components/Badge'
import { Button } from '../components/Button'
import { ChoiceRow } from '../components/ChoiceRow'
import { Input } from '../components/Input'
import { Modal } from '../components/Modal'
import { ProgressBar } from '../components/ProgressBar'
import { StaggeredList, StaggeredItem } from '../components/StaggeredList'
import { LanguageChipInput, type LanguageOption } from '../components/LanguageChipInput'
import { cx } from '../lib/cx'
import { pathTemplateError, pathTemplateErrorFromCode } from '../lib/pathTemplate'
import { calendarNow, seasonTiles, setLook } from '../lib/seasons'
import { useLook } from '../hooks/useSeasons'
import { PageTitle } from '../components/PageTitle'
import { SeasonMark } from '../components/SeasonMark'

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

export function SettingsPage() {
  const { t, i18n } = useTranslation()
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const [storefronts, setStorefronts] = useState<Array<{ id: string; name: string }>>([])
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [pathDraft, setPathDraft] = useState<string | null>(null)
  const [primaryDraft, setPrimaryDraft] = useState<boolean | null>(null)
  const [moveRequest, setMoveRequest] = useState<{ pathTemplate: string; primaryAlbumArtist: boolean } | null>(null)
  const [moveRunning, setMoveRunning] = useState(false)
  const [moveEpoch, setMoveEpoch] = useState(0)
  const flashTimeoutRef = useRef<number | null>(null)

  const reload = () =>
    api
      .settings()
      .then((s) => {
        setSettings(s)
        setAppSettingsCache(s)
      })
      .catch(() => { })
  useEffect(() => {
    reload()
  }, [])

  const uiLang = i18n.resolvedLanguage || 'en'
  useEffect(() => {
    api
      .storefronts(uiLang)
      .then((r) => setStorefronts(r.storefronts))
      .catch(() => { })
  }, [uiLang])

  useEffect(() => {
    return () => {
      if (flashTimeoutRef.current) {
        window.clearTimeout(flashTimeoutRef.current)
      }
    }
  }, [])

  const update = async (patch: Partial<PublicSettings>) => {
    if (!settings) return
    setSettings({ ...settings, ...patch } as PublicSettings)
    try {
      const next = await api.saveSettings(patch)
      setSettings(next)
      setAppSettingsCache(next)
      flash('Saved')
    } catch (err: any) {
      flash(`Error: ${err.message}`, true)
    }
  }

  const flash = (msg: string, _err = false) => {
    if (flashTimeoutRef.current) {
      window.clearTimeout(flashTimeoutRef.current)
    }
    setMessage(msg)
    flashTimeoutRef.current = window.setTimeout(() => {
      setMessage(null)
      flashTimeoutRef.current = null
    }, 2500)
  }

  const requestMove = (pathTemplate: string, primaryAlbumArtist: boolean) => {
    if (!settings || moveRunning) return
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

  if (!settings) {
    return null
  }

  const pathError = pathDraft === null ? null : pathTemplateError(pathDraft)

  return (
    <>
      <AnimatePresence>
        {message && (
          <motion.div
            key="settings-flash"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="messages"
          >
            <div className="message min-h-10 !pr-[18px]">{message}</div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* A column narrower than the page, centered, its title's words where the rows' start. */}
      <StaggeredList className="mx-auto flex w-full max-w-[720px] flex-col gap-[var(--gap-section)]">
        <div className="md:px-4">
          <PageTitle>{t('nav.settings')}</PageTitle>
        </div>

        <StaggeredItem>
          <AppearanceSection settings={settings} update={update} />
        </StaggeredItem>
        <StaggeredItem>
          <SettingsCard title={t('settings.cardAppleCredentials')}>
            <FormRow>
              <AppleCredsForm
                settings={settings}
                onChange={reload}
                disabled={saving}
                setSaving={setSaving}
              />
            </FormRow>
          </SettingsCard>
        </StaggeredItem>

        <StaggeredItem>
          <SettingsCard title={t('settings.cardMediaUserToken')}>
            <FormRow>
              <MediaUserTokenForm settings={settings} onChange={reload} />
            </FormRow>
          </SettingsCard>
        </StaggeredItem>

        <StaggeredItem>
          <SettingsCard title={t('settings.cardCatalog')}>
            <SelectRow
              label={t('settings.language')}
              value={settings.uiLanguage}
              options={[
                { value: 'system', label: t('settings.followSystemDefault') },
                ...SUPPORTED_LANGUAGES.map((code) => ({ value: code, label: LANGUAGE_NATIVE_LABELS[code] })),
              ]}
              onChange={(v) => update({ uiLanguage: v as PublicSettings['uiLanguage'] })}
            />
            <SelectRow
              label={t('settings.storefront')}
              value={settings.storefront}
              options={[
                ...(storefronts.some((s) => s.id === settings.storefront)
                  ? []
                  : [{ value: settings.storefront, label: settings.storefront.toUpperCase() }]),
                ...storefronts.map((s) => ({ value: s.id, label: `${s.name} (${s.id.toUpperCase()})` })),
              ]}
              onChange={(storefront) => update({ storefront })}
            />
            <SwitchRow
              label={t('settings.autoStorefront')}
              checked={settings.autoStorefront}
              onChange={(autoStorefront) => update({ autoStorefront })}
            />
            <ChoicesRow
              label={t('settings.contentRating')}
              value={settings.explicitFilter}
              options={[
                { value: 'explicit', label: t('settings.preferExplicit') },
                { value: 'clean', label: t('settings.preferClean') },
                { value: 'both', label: t('settings.showBoth') },
              ]}
              onChange={(explicitFilter) => update({ explicitFilter })}
            />
          </SettingsCard>
        </StaggeredItem>

        <StaggeredItem>
          <SettingsCard title={t('settings.libraryOutput')}>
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
            <SwitchRow
              label={t('settings.stagingInsideLibrary')}
              checked={settings.stagingInsideMusicLibrary}
              onChange={(stagingInsideMusicLibrary) => update({ stagingInsideMusicLibrary })}
            />
            <ChoicesRow
              label={t('settings.namingConvention')}
              value={settings.namingConvention ?? 'apple'}
              options={[
                { value: 'apple', label: t('settings.namingApple') },
                { value: 'qobuz', label: t('settings.qobuzCompatible') },
              ]}
              onChange={(namingConvention) => update({ namingConvention })}
            />
            <FormRow className="flex flex-col gap-1.5">
              <div>{t('settings.pathTemplate')}</div>
              <Input
                value={pathDraft ?? settings.pathTemplate ?? ''}
                placeholder="$artist/$album/$track. $title"
                spellCheck={false}
                aria-invalid={Boolean(pathError)}
                disabled={moveRunning}
                onChange={(e) => setPathDraft(e.target.value)}
                onBlur={() => {
                  const raw = (pathDraft ?? settings.pathTemplate ?? '').trim()
                  requestMove(raw, primaryDraft ?? Boolean(settings.primaryAlbumArtist))
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
              />
              <HintSlot hint={pathError ? { tone: 'error', text: t(`settings.pathTemplateErrors.${pathError}`) } : null} />
              <div className="sub">{t('settings.pathTemplateHelp')}</div>
            </FormRow>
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
            <LibraryMovePanel
              epoch={moveEpoch}
              onRunning={setMoveRunning}
              onSettled={reload}
            />
            <LibraryMoveDialog
              request={moveRequest}
              onClose={cancelMove}
              onStarted={() => {
                setMoveRequest(null)
                setPathDraft(null)
                setPrimaryDraft(null)
                setMoveEpoch((n) => n + 1)
                reload()
              }}
            />
            <SwitchRow
              label={t('settings.downloadLyrics')}
              checked={settings.downloadLyrics}
              disabled={!settings.hasMediaUserToken}
              onChange={(downloadLyrics) => update({ downloadLyrics })}
            />
            <SelectRow
              label={t('settings.lyricsFormat')}
              value={settings.lyricsFormat}
              disabled={!settings.downloadLyrics}
              options={[
                { value: 'lrc', label: t('settings.lyricsFormatLrc') },
                { value: 'ttml', label: t('settings.lyricsFormatTtml') },
                { value: 'both', label: t('settings.lyricsFormatBoth') },
              ]}
              onChange={(lyricsFormat) => update({ lyricsFormat })}
            />
            <SelectRow
              label={t('settings.coverSize')}
              value={settings.coverSize}
              options={[
                { value: '1400x1400', label: t('settings.coverSize1400') },
                { value: '2000x2000', label: t('settings.coverSize2000') },
                { value: '3000x3000', label: t('settings.coverSize3000') },
                { value: '5000x5000', label: t('settings.coverSize5000') },
              ]}
              onChange={(coverSize) => update({ coverSize })}
            />
            <SelectRow
              label={t('settings.namingLanguageMode')}
              sub={
                settings.namingLanguageMode === 'display'
                  ? undefined
                  : t(`${NAMING_LANGUAGE_MODE_OPTIONS.find((o) => o.value === settings.namingLanguageMode)?.labelKey}Help`)
              }
              value={settings.namingLanguageMode}
              options={NAMING_LANGUAGE_MODE_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
              onChange={(namingLanguageMode) => update({ namingLanguageMode })}
            />
            <FormRow className="flex flex-col gap-2">
              <div>{t('settings.acceptedLanguages')}</div>
              <LanguageChipInput
                value={settings.acceptedLanguages}
                onChange={(next) => update({ acceptedLanguages: next })}
                options={ACCEPTED_LANGUAGE_OPTIONS}
                placeholder={t('settings.acceptedLanguagesPlaceholder')}
                emptyHint={t('settings.acceptedLanguagesEmpty')}
              />
            </FormRow>
          </SettingsCard>
        </StaggeredItem>

        <StaggeredItem>
          <SettingsCard title={t('settings.cardOtherVersions')}>
            <SwitchRow
              label={t('settings.showOtherVersionOptions')}
              checked={settings.versionOptionsEnabled}
              onChange={(versionOptionsEnabled) => update({ versionOptionsEnabled })}
            />
            {settings.versionOptionsEnabled && (
              <VersionsRow
                value={settings.versionOptions}
                onChange={(versionOptions) => update({ versionOptions })}
              />
            )}
          </SettingsCard>
        </StaggeredItem>

        <StaggeredItem>
          <SettingsCard title={t('settings.cardAutoDownloads')}>
            <SwitchRow
              label={t('settings.enableAutoDownloads')}
              checked={settings.autoDownloadsEnabled}
              onChange={(autoDownloadsEnabled) => update({ autoDownloadsEnabled })}
            />
            <SelectRow
              label={t('settings.checkFrequency')}
              value={settings.autoDownloadCheckFrequency}
              options={AUTO_DOWNLOAD_FREQUENCY_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
              onChange={(autoDownloadCheckFrequency) => update({ autoDownloadCheckFrequency })}
            />
          </SettingsCard>
        </StaggeredItem>

        <StaggeredItem>
          <SettingsCard title={t('settings.cardAppleApi')}>
            <AppleStatusCard flash={flash} />
          </SettingsCard>
        </StaggeredItem>

        <StaggeredItem>
          <SettingsCard title={t('settings.cardLibraryMaintenance')}>
            <TagBackfillCard flash={flash} />
            <LyricsBackfillCard flash={flash} />
            <ArtistBackfillCard flash={flash} />
          </SettingsCard>
        </StaggeredItem>

        <StaggeredItem>
          <SettingsCard title={t('settings.cardAccount')}>
            <AccountSection onFlash={flash} />
          </SettingsCard>
        </StaggeredItem>

        <StaggeredItem>
          <SettingsCard title={t('settings.cardIntegrations')}>
            <NavidromeForm settings={settings} onChange={reload} onFlash={flash} />
            <OctoIntegrationForm settings={settings} onChange={reload} onFlash={flash} />
          </SettingsCard>
        </StaggeredItem>

        <StaggeredItem>
          <footer className="pb-1 pt-1 text-center text-xs text-quiet">
            {t('settings.builtBy')}{' '}
            <a
              href="https://github.com/sosjalapeno"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
            >
              sosjalapeno
            </a>
          </footer>
        </StaggeredItem>
      </StaggeredList>
    </>
  )
}

// The look, as nori's Appearance has it: the four season tiles (each its season's paper with its kanji in
// its accent and its name under it, the one worn ringed in that accent; picking one stops following the
// calendar), Follow the calendar, then System, Day, Night or Midnight.
function AppearanceSection({
  settings,
  update,
}: {
  settings: PublicSettings
  update: (patch: Partial<PublicSettings>) => void
}) {
  const { t } = useTranslation()
  const look = useLook()
  const now = calendarNow()
  const following = settings.season === 'follow'
  const worn = following ? now.season : settings.season
  const set = (patch: Partial<Pick<PublicSettings, 'season' | 'appearance'>>) => {
    setLook(patch)
    update(patch)
  }
  return (
    <section>
      <h2 className="group-label !mt-0">{t('settings.appearance')}</h2>
      <div className="mb-2.5 flex gap-2.5" role="radiogroup" aria-label={t('settings.season')}>
        {seasonTiles().map((tile) => {
          const on = worn === tile.season
          return (
            <button
              key={tile.season}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => (!on || following) && set({ season: tile.season })}
              className={cx('flex min-w-0 flex-1 flex-col items-center gap-1.5 text-quiet', on && '!text-ink')}
            >
              <span
                className="grid h-[72px] self-stretch place-items-center rounded-tile"
                style={{
                  background: tile.page,
                  color: tile.accent,
                  boxShadow: `inset 0 0 0 ${on ? '2px' : 'var(--hairline)'} ${on ? tile.accent : 'var(--hair)'}`,
                }}
              >
                <SeasonMark season={tile.season} className="h-8 w-8" />
              </span>
              <span className="max-w-full truncate text-xs font-medium">{t(`settings.seasons.${tile.season}`)}</span>
            </button>
          )
        })}
      </div>
      <div className="grouped">
        <SwitchRow
          label={t('settings.seasonFollow')}
          checked={following}
          onChange={(on) => set({ season: on ? 'follow' : now.season })}
        />
        <ChoicesRow
          label={t('settings.theme')}
          value={look.appearance}
          options={(['system', 'day', 'night', 'midnight'] as const).map((id) => ({
            value: id,
            label: t(`settings.appearances.${id}`),
          }))}
          onChange={(appearance) => set({ appearance })}
        />
      </div>
    </section>
  )
}

function SettingsCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="group-label !mt-0">{title}</h2>
      <div className="grouped">{children}</div>
    </section>
  )
}

type Option<T extends string> = { value: T; label: string }

// A block of a group that is more than one line: a form, or a field with its help.
function FormRow({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cx('group-row !items-stretch py-3', className || '!block')}>{children}</div>
}

function Words({ label, sub }: { label: string; sub?: React.ReactNode }) {
  return (
    <span className="words">
      <span>{label}</span>
      {sub && <span className="sub">{sub}</span>}
    </span>
  )
}

function SwitchRow({ label, sub, checked, disabled, onChange }: {
  label: string
  sub?: React.ReactNode
  checked: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <label className={cx('group-row', disabled ? 'cursor-not-allowed text-quiet' : 'cursor-pointer')}>
      <Words label={label} sub={sub} />
      <input
        type="checkbox"
        className="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  )
}

// Lays a row's choices out as nori's: on one line sharing its width, or when their words don't fit, in
// equal columns, as few rows as fit (two of two, not three and one), else one to a line.
function useChoices(words: string) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = ref.current?.querySelector<HTMLElement>('.choices')
    if (!row) return
    const fit = () => {
      const chips = [...row.querySelectorAll<HTMLElement>(':scope > .chip')]
      row.style.gridTemplateColumns = `repeat(${chips.length}, max-content)`
      const widths = chips.map((chip) => chip.offsetWidth)
      const gap = parseFloat(getComputedStyle(row).columnGap)
      const room = (columns: number) => row.clientWidth - gap * (columns - 1)
      if (widths.reduce((a, b) => a + b, 0) <= room(chips.length)) {
        row.style.gridTemplateColumns = `repeat(${chips.length}, minmax(max-content, 1fr))`
        return
      }
      let columns = chips.length - 1
      while (columns > 1 && (chips.length % columns === 1 || Math.max(...widths) > room(columns) / columns)) columns--
      row.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`
    }
    const sizes = new ResizeObserver(fit)
    sizes.observe(row)
    fit()
    void document.fonts.ready.then(fit)
    return () => sizes.disconnect()
  }, [words])
  return ref
}

// A short choice: every option in sight, the one picked underlined.
function ChoicesRow<T extends string>({ label, value, options, onChange }: {
  label: string
  value: T
  options: Array<Option<T>>
  onChange: (value: T) => void
}) {
  const row = useChoices(options.map((o) => o.label).join())
  return (
    <div ref={row} className="group-row chips-row">
      <span>{label}</span>
      <ChoiceRow className="choices" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            className={cx('chip', o.value === value && 'on')}
            onClick={() => o.value !== value && onChange(o.value)}
          >
            <span>{o.label}</span>
          </button>
        ))}
      </ChoiceRow>
    </div>
  )
}

// The versions offered, any number of them, each with its own underline.
function VersionsRow({ value, onChange }: {
  value: PublicSettings['versionOptions']
  onChange: (value: PublicSettings['versionOptions']) => void
}) {
  const { t } = useTranslation()
  const versions = [
    { group: 'lossless', label: t('settings.versionLossless') },
    { group: 'atmos', label: t('settings.versionAtmos') },
    { group: 'aac', label: t('settings.versionAac') },
  ] as const
  const row = useChoices(versions.map((v) => v.label).join())
  return (
    <div ref={row} className="group-row chips-row">
      <span>{t('settings.versionsToOffer')}</span>
      <ChoiceRow className="choices" role="group" aria-label={t('settings.versionsToOffer')}>
        {versions.map(({ group, label }) => {
          const on = value.includes(group)
          return (
            <button
              key={group}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? value.filter((g) => g !== group) : [...value, group])}
              className={cx('chip', on && 'on')}
            >
              <span>{label}</span>
            </button>
          )
        })}
      </ChoiceRow>
    </div>
  )
}

// A long choice: its value at the row's end. The select lies over the whole row, so the system's own
// picker opens from anywhere on it.
function SelectRow<T extends string>({ label, sub, value, options, disabled, onChange }: {
  label: string
  sub?: string
  value: T
  options: Array<Option<T>>
  disabled?: boolean
  onChange: (value: T) => void
}) {
  return (
    <div
      className={cx(
        'group-row has-[:focus-visible]:bg-[var(--hover)]',
        disabled ? 'opacity-40' : 'hover:bg-[var(--hover)]',
      )}
    >
      <Words label={label} sub={sub} />
      <span className="value max-w-[60%]" aria-hidden>
        {options.find((o) => o.value === value)?.label ?? value}
      </span>
      <ChevronRight className="-ml-2.5 h-5 w-5 shrink-0 text-quiet" aria-hidden />
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as T)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  )
}

type LoginPhase =
  | 'idle'
  | 'preparing'
  | 'checking-network'
  | 'creating'
  | 'signing-in'
  | '2fa-required'
  | 'verifying-2fa'
  | 'starting-main'
  | 'ready'
  | 'failed'

function phaseLabel(p: LoginPhase): string {
  switch (p) {
    case 'preparing': return i18n.t('settings.phasePreparing')
    case 'checking-network': return i18n.t('settings.phaseCheckingNetwork')
    case 'creating': return i18n.t('settings.phaseCreating')
    case 'signing-in': return i18n.t('settings.phaseSigningIn')
    case '2fa-required': return i18n.t('settings.phaseTwoFaRequired')
    case 'verifying-2fa': return i18n.t('settings.phaseVerifyingTwoFa')
    case 'starting-main': return i18n.t('settings.phaseStartingMain')
    case 'ready': return i18n.t('settings.phaseReady')
    case 'failed': return i18n.t('settings.phaseFailed')
    default: return ''
  }
}

function AppleCredsForm({
  settings, onChange, disabled, setSaving,
}: {
  settings: PublicSettings
  onChange: () => void
  disabled: boolean
  setSaving: (b: boolean) => void
}) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [phase, setPhase] = useState<LoginPhase>('idle')
  const [error, setError] = useState<string | null>(null)
  const [failureTail, setFailureTail] = useState<string[]>([])
  const [showFailureTail, setShowFailureTail] = useState(false)
  const [showTwoFa, setShowTwoFa] = useState(false)

  useEventStream((type, data) => {
    if (type !== 'wrapper.login') return
    if (!data?.phase) return
    setPhase(data.phase as LoginPhase)
    if (data.phase === '2fa-required') {
      setShowTwoFa(true)
    } else if (data.phase === 'ready' || data.phase === 'failed' || data.phase === 'verifying-2fa') {
      setShowTwoFa(false)
    }
    if (data.phase === 'failed') {
      setError(data.error || t('settings.phaseFailed'))
      setFailureTail(Array.isArray(data.tail) ? data.tail.map(String) : [])
      setShowFailureTail(false)
      setSaving(false)
    }
    if (data.phase === 'ready') {
      setError(null)
      setFailureTail([])
      setShowFailureTail(false)
      setSaving(false)
      onChange()
    }
  })

  const busy = phase !== 'idle' && phase !== 'ready' && phase !== 'failed'

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email || !password) return
    setError(null)
    setFailureTail([])
    setShowFailureTail(false)
    setPhase('preparing')
    setSaving(true)
    try {
      const r = await api.saveAppleCreds(email, password, true)
      if (!r.loginStarted) {
        setError(r.loginError || t('settings.couldNotStartSignIn'))
        setPhase('failed')
        setSaving(false)
        return
      }
      onChange()
    } catch (err: any) {
      setError(err?.message || t('settings.failed'))
      setPhase('failed')
      setSaving(false)
    }
  }

  const clear = async () => {
    await api.clearAppleCreds()
    setPhase('idle')
    setError(null)
    onChange()
  }

  const retryLogin = async () => {
    setError(null)
    setPhase('preparing')
    setSaving(true)
    try {
      await api.runAppleLogin()
    } catch (err: any) {
      setError(err?.message || t('settings.failed'))
      setPhase('failed')
      setSaving(false)
    }
  }

  const cancel = async () => {
    try {
      await api.cancelAppleLogin()
    } finally {
      setPhase('idle')
      setShowTwoFa(false)
      setSaving(false)
    }
  }

  useEffect(() => {
    if (phase === 'ready') {
      setEmail('')
      setPassword('')
    }
  }, [phase])

  const hardBlocked = Boolean(settings.hardBlockReason)

  return (
    <>
      <form className="space-y-3" onSubmit={save}>
        {hardBlocked && (
          <div className="rounded-tile border border-rose-400/40 bg-rose-500/[0.08] p-4 space-y-2">
            <div className="flex items-center gap-2 text-rose-300 font-semibold">
              <AlertCircle className="h-4 w-4" />
              {t('settings.appleAccountLocked')}
            </div>
            <div className="text-sm text-white/80">{settings.hardBlockReason}</div>
            <ol className="text-sm text-white/70 list-decimal pl-5 space-y-1">
              <li>
                {t('settings.resetPasswordAt')}{' '}
                <a href="https://iforgot.apple.com" target="_blank" rel="noopener noreferrer" className="underline">iforgot.apple.com</a>.
              </li>
              <li>{t('settings.signInOnTrustedDevice')}</li>
              <li>{t('settings.waitThenClear', { clear: t('settings.clear') })}</li>
            </ol>
            <p className="text-xs text-quiet">
              {t('settings.lockoutWarning')}
            </p>
          </div>
        )}

        {settings.hasAppleCreds ? (
          <div className="text-sm text-white/70">
            {t('settings.current')} <span className="text-white">{settings.appleEmailMasked}</span>
          </div>
        ) : (
          <div className="text-sm text-quiet">
            {t('settings.noAppleCredsStored')}
          </div>
        )}
        <div className="grid gap-2 md:grid-cols-2">
          <Input type="email" placeholder={t('settings.appleIdEmail')} autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} />
          <Input type="password" placeholder={t('settings.password')} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
        </div>
        <div className="flex gap-2 flex-wrap min-h-[40px]">
          <AnimatePresence initial={false} mode="popLayout">
            {(busy || (email && password && !hardBlocked) || !settings.hasAppleCreds) && (
              <motion.div
                key="save"
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                transition={{ type: 'spring', stiffness: 400, damping: 30 }}
              >
                <Button
                  type="submit"
                  disabled={disabled || busy || !email || !password || hardBlocked}
                  title={hardBlocked ? t('settings.clearLockoutFirst') : t('settings.saveCredentials')}
                >
                  {busy ? t('settings.signingIn') : t('settings.saveAndSignIn')}
                </Button>
              </motion.div>
            )}
            {settings.hasAppleCreds && !busy && (
              <motion.div
                key="creds-actions"
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                className="flex gap-2"
              >
                {!hardBlocked && <Button onClick={retryLogin}>{t('settings.reRunSignIn')}</Button>}
                <Button onClick={clear}>{t('settings.clear')}</Button>
              </motion.div>
            )}
            {busy && (
              <motion.div
                key="cancel"
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                transition={{ type: 'spring', stiffness: 400, damping: 30 }}
              >
                <Button onClick={cancel}>{t('settings.cancel')}</Button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {error && (
          <Badge variant="bad" className="max-w-full">
            <span className="truncate">{error}</span>
          </Badge>
        )}
        {error && (
          <div className="-mt-1 ml-0.5 text-xs text-quiet">
            <a
              href="https://github.com/sosjalapeno/alacarte#sign-in-troubleshooting"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
            >
              {t('settings.troubleshooting')}
            </a>
          </div>
        )}
        {phase === 'failed' && failureTail.length > 0 && (
          <div className="space-y-2 rounded-tile border-hair bg-white/[0.02] p-3">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowFailureTail((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs text-white/70 hover:text-white"
              >
                {showFailureTail ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                {t('settings.showWrapperLog')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(failureTail.join('\n'))
                  } catch { }
                }}
                className="inline-flex items-center gap-1.5 text-xs text-quiet hover:text-white"
              >
                <Copy className="h-3.5 w-3.5" />
                {t('settings.copy')}
              </button>
            </div>
            {showFailureTail && (
              <pre className="max-h-52 overflow-auto rounded-tile border-hair bg-[var(--field)] px-3 py-2 text-[11px] leading-5 text-white/80 font-mono whitespace-pre-wrap break-words">
                {/* Backend already redacts Apple email/password to [redacted-email]/[redacted-password]. */}
                {failureTail.join('\n')}
              </pre>
            )}
          </div>
        )}
        {!error && phase !== 'idle' && phase !== 'failed' && (
          <Badge variant={phase === 'ready' ? 'ok' : 'accent'} className="max-w-full">
            <span className="truncate">{phaseLabel(phase)}</span>
          </Badge>
        )}

      </form>
      {showTwoFa && (
        <TwoFaModal onClose={() => setShowTwoFa(false)} onCancel={cancel} />
      )}
    </>
  )
}

function TwoFaModal({ onClose, onCancel }: { onClose: () => void; onCancel: () => void }) {
  const { t } = useTranslation()
  const [code, setCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleaned = code.replace(/\D/g, '')
    if (cleaned.length !== 6) {
      setErr(t('settings.enterSixDigitCode'))
      return
    }
    setErr(null)
    setSubmitting(true)
    try {
      await api.submitAppleTwoFa(cleaned)
      onClose()
    } catch (e: any) {
      setErr(e?.message || t('settings.failed'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal open={true} onClose={onCancel} className="max-w-sm p-[var(--pad-dialog)]" label={t('settings.twoFactorCode')}>
      <h3 className="text-[19px] font-semibold leading-[26px] md:text-[17px] md:leading-[22px] mb-1">{t('settings.twoFactorCode')}</h3>
      <p className="text-sm text-quiet mb-4">
        {t('settings.twoFactorCodeHelp')}
      </p>
      <form onSubmit={submit} className="space-y-3">
        <Input
          ref={inputRef}
          inputMode="numeric"
          pattern="\d*"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="••••••"
          className="tracking-[0.5em] text-center text-xl"
          value={code}
          onChange={(e) =>
            setCode(e.target.value.replace(/\D/g, '').slice(0, 6))
          }
          disabled={submitting}
        />
        {err && (
          <Badge variant="bad" className="max-w-full">
            <span className="truncate">{err}</span>
          </Badge>
        )}
        <div className="flex gap-2 justify-end">
          <Button onClick={onCancel} disabled={submitting}>{t('settings.cancelSignIn')}</Button>
          <Button type="submit" disabled={submitting || code.replace(/\D/g, '').length !== 6}>
            {submitting ? t('settings.verifying') : t('settings.verify')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function MediaUserTokenForm({ settings, onChange }: { settings: PublicSettings; onChange: () => void }) {
  const { t } = useTranslation()
  const [token, setToken] = useState('')
  const [msg, setMsg] = useState<string | null>(null)

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!token) return
    try {
      await api.saveMediaUserToken(token)
      setToken('')
      setMsg(t('settings.saved'))
      onChange()
    } catch (err: any) {
      setMsg(t('settings.errorPrefix', { message: err.message }))
    }
  }
  const clear = async () => {
    await api.clearMediaUserToken()
    setMsg(t('settings.cleared'))
    onChange()
  }

  return (
    <form className="space-y-3" onSubmit={save}>
      <div className="text-sm text-quiet">
        {t('settings.mediaTokenHelpPre')}{' '}
        <a href="https://music.apple.com" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">music.apple.com</a>
        {t('settings.mediaTokenHelpPost')}
      </div>
      {settings.hasMediaUserToken && (
        <div className="text-sm text-emerald-400">{t('settings.currentlyStored')}</div>
      )}
      <Input type="password" placeholder={t('settings.pasteMediaToken')} value={token} onChange={(e) => setToken(e.target.value)} />
      <div className="flex gap-2 flex-wrap min-h-[40px]">
        <AnimatePresence initial={false} mode="popLayout">
          {token && (
            <motion.div
              key="save"
              layout
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              transition={{ type: 'spring', stiffness: 400, damping: 30 }}
            >
              <Button type="submit">{t('settings.saveToken')}</Button>
            </motion.div>
          )}
          {settings.hasMediaUserToken && (
            <motion.div
              key="clear"
              layout
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              transition={{ type: 'spring', stiffness: 400, damping: 30 }}
            >
              <Button onClick={clear}>{t('settings.clear')}</Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {msg && <div className="text-xs text-quiet">{msg}</div>}
    </form>
  )
}

function NavidromeForm({ settings, onChange, onFlash }: { settings: PublicSettings; onChange: () => void; onFlash: (msg: string, err?: boolean) => void }) {
  const { t } = useTranslation()
  const [enabled, setEnabled] = useState(settings.navidromeEnabled ?? false)
  const [url, setUrl] = useState(settings.navidromeUrl || 'http://navidrome:4533')
  const [user, setUser] = useState(settings.navidromeUser || '')
  const [password, setPassword] = useState('')

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const patch: any = { navidromeEnabled: enabled, navidromeUrl: url, navidromeUser: user }
      if (password) {
        patch.navidromePassword = password
      }
      await api.saveSettings(patch)
      onFlash(t('settings.saved'))
      setPassword('')
      onChange()
    } catch (err: any) {
      onFlash(t('settings.errorPrefix', { message: err.message }), true)
    }
  }

  return (
    <form className="group-row !block py-3" onSubmit={save}>
      <label className="flex cursor-pointer items-center gap-3">
        <Words label={t('settings.enableNavidromeScan')} />
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="switch"
        />
      </label>

      {enabled && (
        <div className="mt-3 space-y-3">
          {settings.hasNavidromeCreds ? (
            <div className="text-sm text-white/70">
              {t('settings.current')} <span className="text-white">{settings.navidromeUser}</span>
            </div>
          ) : (
            <div className="text-sm text-quiet">
              {t('settings.noNavidromeCredsStored')}
            </div>
          )}
          <Input
            type="url"
            placeholder={t('settings.navidromeUrl')}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <div className="grid gap-2 md:grid-cols-2">
            <Input
              type="text"
              placeholder={t('settings.username')}
              autoComplete="username"
              value={user}
              onChange={(e) => setUser(e.target.value)}
            />
            <Input
              type="password"
              placeholder={t('settings.password')}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        </div>
      )}

      <div className="mt-3 flex gap-2 flex-wrap min-h-[40px]">
        <Button type="submit">{t('settings.saveNavidromeSettings')}</Button>
      </div>
    </form>
  )
}

const OCTO_FIESTA_URL = 'https://github.com/filipton/octo-fiesta'

function OctoIntegrationForm({ settings, onChange, onFlash }: { settings: PublicSettings; onChange: () => void; onFlash: (msg: string, err?: boolean) => void }) {
  const { t } = useTranslation()
  const [enabled, setEnabled] = useState(settings.octoIntegrationEnabled ?? false)
  const [token, setToken] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const alacarteUrl = window.location.origin

  const toggle = async (next: boolean) => {
    try {
      await api.saveSettings({ octoIntegrationEnabled: next })
      setEnabled(next)
      setToken(null)
      setShown(false)
      onChange()
      onFlash(next ? t('settings.octoIntegrationOn') : t('settings.octoIntegrationOff'))
    } catch (err: any) {
      onFlash(t('settings.errorPrefix', { message: err.message }), true)
    }
  }

  const loadToken = async () => token ?? (await api.octoIntegrationToken()).token

  const reveal = async () => {
    try {
      if (!shown) setToken(await loadToken())
      setShown(!shown)
    } catch (err: any) {
      onFlash(t('settings.errorPrefix', { message: err.message }), true)
    }
  }

  const copy = async () => {
    try {
      const tok = await loadToken()
      setToken(tok)
      if (!tok) return
      try {
        await navigator.clipboard.writeText(tok)
        onFlash(t('settings.tokenCopied'))
      } catch {
        // clipboard needs https or localhost
        onFlash(t('settings.copyBlocked'), true)
      }
    } catch (err: any) {
      onFlash(t('settings.errorPrefix', { message: err.message }), true)
    }
  }

  const regenerate = async () => {
    try {
      const r = await api.regenerateOctoIntegrationToken()
      setToken(r.token)
      setShown(true)
      onFlash(t('settings.newTokenRegenerated'))
    } catch (err: any) {
      onFlash(t('settings.errorPrefix', { message: err.message }), true)
    }
  }

  return (
    <div className="group-row !block py-3">
      <label className="flex cursor-pointer items-center gap-3">
        <Words
          label={t('settings.letOctoFiestaUseAlacarte')}
          sub={
            <>
              <a href={OCTO_FIESTA_URL} target="_blank" rel="noreferrer" className="underline hover:text-white">
                {t('settings.octoFiestaLinkText')}
              </a>{' '}
              {t('settings.octoFiestaDescription')}
            </>
          }
        />
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => toggle(e.target.checked)}
          className="switch"
        />
      </label>

      {enabled && (
        <div className="mt-3 space-y-3">
          <div className="sub">
            {t('settings.octoFiestaSetupHint')}
          </div>
          <pre className="overflow-x-auto rounded-card border-hair bg-[var(--field)] p-3 text-xs text-white/80 select-all">
{`AppleMusic__AlacarteUrl=${alacarteUrl}
AppleMusic__AlacarteMusicPath=/alacarte-music
AppleMusic__ApiToken=${shown && token ? token : '••••••••••••••••'}`}
          </pre>
          <div className="flex gap-2 flex-wrap">
            <Button type="button" variant="ghost" onClick={reveal}>{shown ? t('settings.hideToken') : t('settings.showToken')}</Button>
            <Button type="button" variant="ghost" onClick={copy}>{t('settings.copyToken')}</Button>
            <Button type="button" variant="ghost" onClick={regenerate}>{t('settings.regenerateToken')}</Button>
          </div>
        </div>
      )}
    </div>
  )
}

const PASSWORD_MIN = 12
const USERNAME_MIN = 2
const USERNAME_MAX = 32
const USERNAME_REGEX = /^[a-zA-Z0-9._-]+$/

function AccountSection({ onFlash }: { onFlash: (msg: string, err?: boolean) => void }) {
  const { t } = useTranslation()
  const [username, setUsername] = useState<string | null>(null)
  const [showRevoke, setShowRevoke] = useState(false)
  const [revokePassword, setRevokePassword] = useState('')
  const [revoking, setRevoking] = useState(false)
  const [revokeError, setRevokeError] = useState<string | null>(null)
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const [signingOut, setSigningOut] = useState(false)

  const signOut = async () => {
    if (signingOut) return
    setSigningOut(true)
    try {
      await api.authLogout()
    } catch {
      // ignore — reload regardless so the auth gate shows
    }
    window.location.reload()
  }

  useEffect(() => {
    api
      .authState()
      .then((s) => setUsername(s.username))
      .catch(() => { })
  }, [])

  return (
    <>
      {username && (
        <div className="group-row">
          <Words label={t('settings.signedInAs')} />
          <span className="value">{username}</span>
        </div>
      )}

      <ChangeUsernameForm
        currentUsername={username}
        onUpdated={(name) => {
          setUsername(name)
          onFlash(t('settings.usernameUpdated'))
        }}
      />

      <ChangePasswordForm onUpdated={() => onFlash(t('settings.passwordUpdated'))} />

      <div className="group-row !block py-3 space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setConfirmSignOut(true)}>{t('nav.signOut')}</Button>
          <Button
            onClick={() => {
              setShowRevoke((v) => !v)
              setRevokeError(null)
            }}
          >
            {t('settings.signOutOnAllDevices')}
          </Button>
        </div>
        {showRevoke && (
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              if (!revokePassword || revoking) return
              setRevoking(true)
              setRevokeError(null)
              try {
                await api.authRevokeAll(revokePassword)
                setRevokePassword('')
                setShowRevoke(false)
                onFlash(t('settings.signedOutOnAllOtherDevices'))
              } catch (err: any) {
                setRevokeError(err?.message || t('settings.failedToRevokeSessions'))
              } finally {
                setRevoking(false)
              }
            }}
            className="space-y-2"
          >
            <Input
              type="password"
              placeholder={t('settings.currentPassword')}
              value={revokePassword}
              onChange={(e) => {
                setRevokePassword(e.target.value)
                if (revokeError) setRevokeError(null)
              }}
              autoComplete="current-password"
              disabled={revoking}
            />
            {revokeError && <div className="text-xs text-rose-300">{revokeError}</div>}
            <div className="flex items-center gap-2">
              <Button type="submit" disabled={revoking || !revokePassword}>
                {revoking ? t('settings.revoking') : t('settings.confirmSignOutEverywhere')}
              </Button>
              <Button
                onClick={() => {
                  setShowRevoke(false)
                  setRevokePassword('')
                  setRevokeError(null)
                }}
                disabled={revoking}
              >
                {t('settings.cancel')}
              </Button>
            </div>
          </form>
        )}
      </div>
      <Modal
        open={confirmSignOut}
        onClose={() => !signingOut && setConfirmSignOut(false)}
        placement="center"
        label="Confirm sign out"
        className="!max-w-[24rem]"
      >
        <div className="p-[var(--pad-dialog)]">
          <h2 className="text-[19px] font-semibold leading-[26px] md:text-[17px] md:leading-[22px]">{t('nav.confirmSignOut')}</h2>
          <div className="mt-6 flex justify-end gap-1">
            <Button onClick={() => setConfirmSignOut(false)} disabled={signingOut} variant="ghost">
              {t('nav.cancel')}
            </Button>
            <Button onClick={signOut} disabled={signingOut} variant="ghost" className="!text-rose-500">
              {signingOut ? 'Signing out…' : t('nav.signOut')}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  )
}

function ChangeUsernameForm({
  currentUsername,
  onUpdated,
}: {
  currentUsername: string | null
  onUpdated: (newUsername: string) => void
}) {
  const { t } = useTranslation()
  const [next, setNext] = useState('')
  const [pw, setPw] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const trimmed = next.trim()
  const tooShort = trimmed.length > 0 && trimmed.length < USERNAME_MIN
  const tooLong = trimmed.length > USERNAME_MAX
  const badChars = trimmed.length > 0 && !USERNAME_REGEX.test(trimmed)
  const sameAsCurrent = currentUsername != null && trimmed === currentUsername
  const valid =
    trimmed.length >= USERNAME_MIN && trimmed.length <= USERNAME_MAX && !badChars && !sameAsCurrent
  const canSubmit = !submitting && valid && pw.length > 0

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSubmit) return
    setErr(null)
    setSubmitting(true)
    try {
      const res = await api.authChangeUsername(pw, trimmed)
      setNext('')
      setPw('')
      onUpdated(res.username)
    } catch (e: any) {
      setErr(e?.message || t('settings.failedToChangeUsername'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={submit} className="group-row !block py-3 space-y-3">
      <div>{t('settings.changeUsername')}</div>
      <div className="grid gap-3 md:grid-cols-2">
        <Input
          type="text"
          placeholder={t('settings.newUsername')}
          value={next}
          onChange={(e) => {
            setNext(e.target.value)
            if (err) setErr(null)
          }}
          autoComplete="username"
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          disabled={submitting}
          className={cx(
            (tooShort || tooLong || badChars) &&
            'border-rose-400/50 focus:border-rose-400/70',
          )}
        />
        <Input
          type="password"
          placeholder={t('settings.currentPassword')}
          value={pw}
          onChange={(e) => {
            setPw(e.target.value)
            if (err) setErr(null)
          }}
          autoComplete="current-password"
          disabled={submitting}
        />
      </div>
      <HintSlot
        hint={
          err
            ? { tone: 'error', text: err }
            : badChars
              ? { tone: 'warn', text: t('settings.usernameBadChars') }
              : tooShort
                ? { tone: 'warn', text: t('settings.usernameTooShort', { min: USERNAME_MIN }) }
                : tooLong
                  ? { tone: 'warn', text: t('settings.usernameTooLong', { max: USERNAME_MAX }) }
                  : sameAsCurrent
                    ? { tone: 'dim', text: t('settings.pickDifferentUsername') }
                    : null
        }
      />
      <div>
        <Button
          type="submit"
          className={cx(!canSubmit && 'opacity-50 cursor-not-allowed pointer-events-none')}
          disabled={!canSubmit}
        >
          {submitting ? t('settings.saving') : t('settings.changeUsername')}
        </Button>
      </div>
    </form>
  )
}

function ChangePasswordForm({ onUpdated }: { onUpdated: () => void }) {
  const { t } = useTranslation()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const tooShort = next.length > 0 && next.length < PASSWORD_MIN
  const mismatch = confirm.length > 0 && confirm !== next
  const canSubmit =
    !submitting &&
    current.length > 0 &&
    next.length >= PASSWORD_MIN &&
    confirm === next

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSubmit) return
    setErr(null)
    setSubmitting(true)
    try {
      await api.authChangePassword(current, next)
      setCurrent('')
      setNext('')
      setConfirm('')
      onUpdated()
    } catch (e: any) {
      setErr(e?.message || t('settings.failedToChangePassword'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={submit} className="group-row !block py-3 space-y-3">
      <div>{t('settings.changePassword')}</div>
      <div className="grid gap-3 md:grid-cols-3">
        <Input
          type="password"
          placeholder={t('settings.currentPassword')}
          value={current}
          onChange={(e) => {
            setCurrent(e.target.value)
            if (err) setErr(null)
          }}
          autoComplete="current-password"
          disabled={submitting}
        />
        <Input
          type="password"
          placeholder={t('settings.newPassword')}
          value={next}
          onChange={(e) => {
            setNext(e.target.value)
            if (err) setErr(null)
          }}
          autoComplete="new-password"
          disabled={submitting}
          className={cx(
            tooShort &&
            'border-rose-400/50 focus:border-rose-400/70',
          )}
        />
        <Input
          type="password"
          placeholder={t('settings.confirmNewPassword')}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
          disabled={submitting}
          className={cx(
            mismatch &&
            'border-rose-400/50 focus:border-rose-400/70',
          )}
        />
      </div>
      <HintSlot
        hint={
          err
            ? { tone: 'error', text: err }
            : tooShort
              ? { tone: 'warn', text: t('settings.passwordTooShort', { min: PASSWORD_MIN }) }
              : mismatch
                ? { tone: 'warn', text: t('settings.passwordsDontMatch') }
                : null
        }
      />
      <div>
        <Button
          type="submit"
          className={cx(!canSubmit && 'opacity-50 cursor-not-allowed pointer-events-none')}
          disabled={!canSubmit}
        >
          {submitting ? t('settings.saving') : t('settings.changePassword')}
        </Button>
      </div>
    </form>
  )
}

type HintTone = 'dim' | 'warn' | 'error'

const HINT_TONE: Record<HintTone, string> = {
  dim: 'text-quiet',
  warn: 'text-amber-300/85',
  error: 'text-rose-300',
}

function HintSlot({ hint }: { hint: { tone: HintTone; text: string } | null }) {
  return (
    <AnimatePresence initial={false}>
      {hint && (
        <motion.div
          key="hint-slot"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          style={{ overflow: 'hidden' }}
        >
          <div className={cx('pt-1 text-xs', HINT_TONE[hint.tone])}>{hint.text}</div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

type BackfillStatusBase = {
  running: boolean
  phase?: 'idle' | 'scanning' | 'matching' | 'waiting' | 'done'
  scanned: number
  total: number
  albumsDone?: number
  albumsTotal?: number
  appleCalls?: number
  waitingUntil?: number | null
  current: string | null
  finishedAt: number | null
  stopRequested: boolean
}

function BackfillCard<S extends BackfillStatusBase>({
  flash,
  icon: Icon,
  title,
  description,
  actionLabel,
  confirmTitle,
  startedMessage,
  load,
  start: startRun,
  stop: stopRun,
  badges,
}: {
  flash: (msg: string) => void
  icon: typeof Tags
  title: string
  description: string
  actionLabel: string
  confirmTitle: string
  startedMessage: string
  load: () => Promise<S>
  start: () => Promise<S>
  stop: () => Promise<unknown>
  badges: (status: S, finished: boolean) => React.ReactNode
}) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<S | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(() => {
    load().then(setStatus).catch(() => {})
  }, [load])

  useEffect(() => {
    refresh()
  }, [refresh])

  useEffect(() => {
    if (!status?.running) return
    const timer = setInterval(refresh, 2000)
    return () => clearInterval(timer)
  }, [status?.running, refresh])

  const start = async () => {
    setBusy(true)
    setError(null)
    try {
      setStatus(await startRun())
      setConfirmOpen(false)
      flash(startedMessage)
    } catch (err: any) {
      setError(err?.message || t('settings.failedToStartBackfill'))
      setConfirmOpen(false)
    } finally {
      setBusy(false)
    }
  }

  const stop = async () => {
    setBusy(true)
    try {
      await stopRun()
    } catch {}
    setBusy(false)
    refresh()
  }

  const running = Boolean(status?.running)
  const waitLabel = useWaitLabel(running ? status?.waitingUntil : null)
  const pct =
    status && status.total > 0
      ? Math.min(100, Math.round((status.scanned / status.total) * 100))
      : 0

  return (
    <section className="group-row !block py-3">
      <div className="space-y-3">
        <div className="flex flex-col items-start gap-3 md:flex-row md:items-center">
          <Words label={title} sub={description} />
          {running ? (
            <button
              type="button"
              onClick={stop}
              disabled={busy || status!.stopRequested}
              className="pill small quiet max-w-full py-1.5 !whitespace-normal !text-rose-500"
            >
              {status!.stopRequested ? t('settings.stopping') : t('settings.stopBackfill')}
            </button>
          ) : (
            <button type="button" onClick={() => setConfirmOpen(true)} className="pill small quiet max-w-full py-1.5 !whitespace-normal">
              {actionLabel}
            </button>
          )}
        </div>

        {running && (
          <div className="space-y-2">
            <ProgressBar
              value={status!.phase === 'scanning' ? 0 : pct}
              label={
                status!.phase === 'scanning'
                  ? t('settings.backfillScanning', { count: status!.total })
                  : t('settings.backfillProgress', { pct, scanned: status!.scanned, total: status!.total })
              }
            />
            {status!.waitingUntil && (
              <div className="text-xs text-amber-200/80">
                {t('settings.backfillWaitingApple', { time: waitLabel })}
              </div>
            )}
            {!!status!.albumsTotal && (
              <div className="text-xs text-quiet">
                {t('settings.backfillAlbums', {
                  done: status!.albumsDone ?? 0,
                  total: status!.albumsTotal,
                  calls: status!.appleCalls ?? 0,
                })}
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">{badges(status!, false)}</div>
            {status!.current && (
              <div
                className="truncate text-xs text-quiet"
                title={status!.current}
              >
                {status!.current}
              </div>
            )}
            {status!.stopRequested && (
              <div className="text-xs text-quiet">
                {t('settings.stoppingAfterCurrentFile')}
              </div>
            )}
          </div>
        )}

        {!running && status?.finishedAt && (
          <div className="flex flex-wrap items-center gap-1.5">{badges(status, true)}</div>
        )}

        {error && <Badge variant="bad">{error}</Badge>}
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        label={actionLabel}
        placement="center"
        className="!max-w-[36rem]"
      >
        <div className="p-[var(--pad-dialog)]">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center text-quiet">
              <Icon className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-quiet">
                {actionLabel}
              </div>
              <h2 className="mt-1 text-[19px] font-semibold leading-[26px] md:text-[17px] md:leading-[22px]">
                {confirmTitle}
              </h2>
            </div>
          </div>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              onClick={() => setConfirmOpen(false)}
              disabled={busy}
              variant="ghost"
            >
              {t('settings.cancel')}
            </Button>
            <Button onClick={start} disabled={busy}>
              <Icon className="h-4 w-4" />
              {busy ? t('settings.starting') : t('settings.startBackfill')}
            </Button>
          </div>
        </div>
      </Modal>
    </section>
  )
}

function AppleStatusCard({ flash }: { flash: (msg: string, err?: boolean) => void }) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<AppleStatus | null>(null)
  const [form, setForm] = useState<{ interval: string; min: string; adaptive: boolean; pace: boolean; cooldown: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(
    () =>
      api
        .appleStatus()
        .then((s) => {
          setStatus(s)
          setForm(
            (prev) =>
              prev ?? {
                interval: String(s.config.intervalMs / 1000),
                min: String(s.config.minIntervalMs / 1000),
                adaptive: s.config.adaptive,
                pace: s.config.paceIntegration,
                cooldown: String(s.config.cooldownMinutes),
              },
          )
        })
        .catch(() => {}),
    [],
  )

  useEffect(() => {
    load()
    const timer = setInterval(load, 5000)
    return () => clearInterval(timer)
  }, [load])

  if (!status || !form) return null

  const minutes = Math.max(1, Math.round(status.cooldownSeconds / 60))
  const wait =
    status.cooldownSeconds >= 90
      ? t('settings.timeMinutes', { count: minutes })
      : t('settings.timeSeconds', { count: status.cooldownSeconds })

  const save = async (next: typeof form, reread = false) => {
    setBusy(true)
    try {
      await api.saveSettings({
        appleGatewayIntervalMs: Math.round(Number(next.interval) * 1000) || null,
        appleGatewayMinIntervalMs: Math.round(Number(next.min) * 1000) || null,
        appleGatewayAdaptive: next.adaptive,
        appleGatewayPaceIntegration: next.pace,
        appleGatewayCooldownMinutes: Math.round(Number(next.cooldown)) || null,
      })
      if (reread) setForm(null)
      await load()
      flash(t('settings.saved'))
    } catch (err: any) {
      flash(t('settings.errorPrefix', { message: err.message }), true)
    } finally {
      setBusy(false)
    }
  }

  const change = (patch: Partial<typeof form>) => {
    const next = { ...form, ...patch }
    setForm(next)
    save(next)
  }

  const saveNumbers = () => {
    const c = status.config
    const same =
      Math.round(Number(form.interval) * 1000) === c.intervalMs &&
      Math.round(Number(form.min) * 1000) === c.minIntervalMs &&
      Math.round(Number(form.cooldown)) === c.cooldownMinutes
    if (!same) save(form, true)
  }

  const numberProps = {
    onBlur: saveNumbers,
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') e.currentTarget.blur()
    },
  }

  const toggle = async (on: boolean) => {
    setBusy(true)
    try {
      await api.saveSettings({ appleGatewayEnabled: on })
      await load()
      flash(t('settings.saved'))
    } catch (err: any) {
      flash(t('settings.errorPrefix', { message: err.message }), true)
    } finally {
      setBusy(false)
    }
  }

  const reset = async () => {
    setBusy(true)
    try {
      setStatus(await api.resetApplePace())
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <SwitchRow
        label={t('settings.appleLimitLabel')}
        checked={status.config.enabled}
        disabled={busy}
        onChange={toggle}
      />
      <AnimatePresence initial={false}>
        {status.config.enabled && (
          <motion.div
            key="apple-limit"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            style={{ overflow: 'hidden' }}
          >
            <FormRow className="!block space-y-2.5">
              <Badge variant={status.state === 'ok' ? 'ok' : status.state === 'cooldown' ? 'bad' : 'warn'}>
                {status.state === 'cooldown'
                  ? t('settings.appleStatusCooldown', { time: wait })
                  : status.state === 'probing'
                    ? t('settings.appleStatusProbing')
                    : t('settings.appleStatusOk')}
              </Badge>
              <div className="text-[13px] text-quiet">
                {t('settings.applePace', { seconds: (status.intervalMs / 1000).toFixed(1) })}
              </div>
              <div className="text-[13px] text-quiet">{t('settings.appleQueued', status.queued)}</div>
              {status.rateLimited24h > 0 && (
                <div className="text-[13px] text-amber-200/80">
                  {t('settings.appleRateLimited24h', { count: status.rateLimited24h })}
                </div>
              )}
              {status.learnedFloorMs > 0 && (
                <div className="flex flex-wrap items-center gap-3 text-[13px] text-quiet">
                  <span>{t('settings.appleLearnedFloor', { seconds: (status.learnedFloorMs / 1000).toFixed(1) })}</span>
                  <Button type="button" variant="ghost" onClick={reset} disabled={busy}>
                    {t('settings.appleResetLearned')}
                  </Button>
                </div>
              )}
            </FormRow>
            <FormRow className="!grid gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-[13px] text-quiet">
                <span>{t('settings.appleIntervalLabel')}</span>
                <Input type="number" min="0.1" max="30" step="0.1" value={form.interval}
                  onChange={(e) => setForm({ ...form, interval: e.target.value })} {...numberProps} />
              </label>
              <label className="space-y-1 text-[13px] text-quiet">
                <span>{t('settings.appleMinIntervalLabel')}</span>
                <Input type="number" min="0.1" max="30" step="0.1" value={form.min}
                  onChange={(e) => setForm({ ...form, min: e.target.value })} {...numberProps} />
              </label>
              <label className="space-y-1 text-[13px] text-quiet">
                <span>{t('settings.appleCooldownLabel')}</span>
                <Input type="number" min="1" max="240" step="1" value={form.cooldown}
                  onChange={(e) => setForm({ ...form, cooldown: e.target.value })} {...numberProps} />
              </label>
            </FormRow>
            <SwitchRow
              label={t('settings.appleAdaptiveLabel')}
              checked={form.adaptive}
              onChange={(adaptive) => change({ adaptive })}
            />
            <SwitchRow
              label={t('settings.appleLimitIntegrationLabel')}
              checked={form.pace}
              onChange={(pace) => change({ pace })}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

function moveErrorText(t: (key: string) => string, err: { code?: string | null; message?: string }) {
  const code = err?.code || ''
  if (code === 'libraryMove.busy') return t('settings.moveLibraryBusy')
  if (code === 'libraryMove.running') return t('settings.moveLibraryRunning')
  if (code === 'libraryMove.nothingToUndo') return t('settings.moveLibraryNothingToUndo')
  const pathCode = pathTemplateErrorFromCode(code)
  if (pathCode) return t(`settings.pathTemplateErrors.${pathCode}`)
  return err?.message || t('settings.failed')
}

function skipReason(t: (key: string, opts?: Record<string, unknown>) => string, reason: string) {
  const key = `settings.moveSkip.${reason}`
  const text = t(key)
  return text === key ? reason : text
}

function LibraryMoveDialog({
  request,
  onClose,
  onStarted,
}: {
  request: { pathTemplate: string; primaryAlbumArtist: boolean } | null
  onClose: () => void
  onStarted: () => void
}) {
  const { t } = useTranslation()
  const [preview, setPreview] = useState<LibraryMovePreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!request) {
      setPreview(null)
      setError(null)
      return
    }
    let cancelled = false
    setPreview(null)
    setError(null)
    api
      .previewLibraryMove(request)
      .then((next) => {
        if (!cancelled) setPreview(next)
      })
      .catch((err: any) => {
        if (!cancelled) setError(moveErrorText(t, err))
      })
    return () => {
      cancelled = true
    }
  }, [request, t])

  const confirm = async () => {
    if (!request) return
    setBusy(true)
    setError(null)
    try {
      await api.startLibraryMove(request)
      onStarted()
    } catch (err: any) {
      setError(moveErrorText(t, err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={Boolean(request)} onClose={onClose} label={t('settings.moveLibraryTitle')} placement="center" className="!max-w-[36rem]">
      <div className="p-[var(--pad-dialog)]">
        <h2 className="text-[19px] font-semibold leading-[26px] md:text-[17px] md:leading-[22px]">{t('settings.moveLibraryTitle')}</h2>
        {preview && (
          <div className="mt-4 space-y-3">
            <div className="space-y-1">
              {preview.samples.map((sample) => (
                <div key={sample.kind} className="break-all font-mono text-[13px] text-white/80">
                  {sample.path}
                </div>
              ))}
            </div>
            <div className="text-[13px] text-quiet">
              {preview.move === 0
                ? t('settings.moveLibraryNone')
                : t('settings.moveLibraryCounts', { move: preview.move, inPlace: preview.inPlace })}
            </div>
            {preview.skipped > 0 && (
              <div className="space-y-1">
                <div className="text-[13px] text-quiet">{t('settings.moveLibrarySkipped', { count: preview.skipped })}</div>
                {preview.skippedItems.map((item) => (
                  <div key={`${item.path}:${item.reason}`} className="truncate text-xs text-quiet" title={item.path}>
                    {item.path} · {skipReason(t, item.reason)}
                  </div>
                ))}
              </div>
            )}
            {preview.navidrome.losesPlays && (
              <div className="text-[13px] text-amber-200/80">
                {t('settings.moveLibraryNavidrome', { version: preview.navidrome.version })}
              </div>
            )}
            {preview.navidrome.versionUnknown && (
              <div className="text-[13px] text-amber-200/80">{t('settings.moveLibraryNavidromeUnknown')}</div>
            )}
            {preview.navidrome.retagLosesPlays && (
              <div className="text-[13px] text-amber-200/80">{t('settings.moveLibraryNavidromeRetag')}</div>
            )}
          </div>
        )}
        {request && !preview && !error && (
          <div className="mt-4 text-[13px] text-quiet">{t('settings.moveLibraryPlanning')}</div>
        )}
        {error && <div className="mt-4 text-[13px] text-rose-300">{error}</div>}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose} disabled={busy} variant="ghost">
            {t('settings.cancel')}
          </Button>
          <Button onClick={confirm} disabled={busy || !preview || Boolean(error)}>
            {busy ? t('settings.starting') : t('settings.moveLibraryConfirm')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function LibraryMovePanel({
  epoch,
  onRunning,
  onSettled,
}: {
  epoch: number
  onRunning: (running: boolean) => void
  onSettled: () => void
}) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<LibraryMoveStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const onRunningRef = useRef(onRunning)
  const onSettledRef = useRef(onSettled)
  const wasRunning = useRef(false)
  onRunningRef.current = onRunning
  onSettledRef.current = onSettled

  const refresh = useCallback(() => {
    api.libraryMoveStatus().then(setStatus).catch(() => {})
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh, epoch])

  useEventStream((type, data) => {
    if (type !== 'library.move.progress') return
    setStatus(data)
  })

  useEffect(() => {
    const running = Boolean(status?.running)
    onRunningRef.current(running)
    if (wasRunning.current && !running) onSettledRef.current()
    wasRunning.current = running
  }, [status?.running])

  useEffect(() => {
    if (!status?.running) return
    const timer = setInterval(refresh, 2000)
    return () => clearInterval(timer)
  }, [status?.running, refresh])

  if (!status || (!status.running && !status.canUndo)) return null

  const pct = status.total > 0 ? Math.min(100, Math.round((status.scanned / status.total) * 100)) : 0
  const label =
    status.phase === 'planning'
      ? t('settings.moveLibraryPlanning')
      : status.phase === 'waiting'
        ? t('settings.moveLibraryWaiting')
        : status.phase === 'playlists'
          ? t('settings.moveLibraryPlaylists')
          : status.phase === 'scanning'
            ? t('settings.moveLibraryScanning')
            : t('settings.moveLibraryProgress', { pct, scanned: status.scanned, total: status.total })

  const stop = async () => {
    setBusy(true)
    try {
      await api.stopLibraryMove()
    } catch {}
    setBusy(false)
    refresh()
  }

  const undo = async () => {
    setBusy(true)
    setError(null)
    try {
      setStatus(await api.undoLibraryMove())
    } catch (err: any) {
      setError(moveErrorText(t, err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="group-row !block py-3 space-y-2">
      {status.running && (
        <>
          <ProgressBar value={status.phase === 'moving' ? pct : 0} label={label} />
          {status.current && (
            <div className="truncate text-xs text-quiet" title={status.current}>
              {status.current}
            </div>
          )}
          {status.stopRequested && <div className="text-xs text-quiet">{t('settings.stoppingAfterCurrentFile')}</div>}
        </>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Badge variant="ok">{t('settings.moveLibraryMoved', { count: status.moved })}</Badge>
        <Badge>{t('settings.moveLibraryInPlace', { count: status.inPlace })}</Badge>
        {status.skipped > 0 && <Badge variant="warn">{t('settings.moveLibrarySkipped', { count: status.skipped })}</Badge>}
        {status.failed > 0 && <Badge variant="bad">{t('settings.moveLibraryFailed', { count: status.failed })}</Badge>}
      </div>
      {!status.running && status.skippedItems.length > 0 && (
        <div className="space-y-1">
          {status.skippedItems.slice(0, 4).map((item) => (
            <div key={`${item.path}:${item.reason}`} className="truncate text-xs text-quiet" title={item.path}>
              {item.path} · {skipReason(t, item.reason)}
            </div>
          ))}
        </div>
      )}
      {error && <div className="text-[13px] text-rose-300">{error}</div>}
      <div>
        {status.running ? (
          <Button onClick={stop} disabled={busy || status.stopRequested} variant="ghost" className="!text-rose-500">
            {status.stopRequested ? t('settings.stopping') : t('settings.moveLibraryStop')}
          </Button>
        ) : (
          status.canUndo && (
            <Button onClick={undo} disabled={busy} variant="ghost">
              {t('settings.moveLibraryUndo')}
            </Button>
          )
        )}
      </div>
    </div>
  )
}

function TagBackfillCard({ flash }: { flash: (msg: string) => void }) {
  const { t } = useTranslation()
  return (
    <BackfillCard<TagBackfillStatus>
      flash={flash}
      icon={Tags}
      title={t('settings.cardLibraryTags')}
      description={t('settings.libraryTagsDescription')}
      actionLabel={t('settings.backfillLibraryTags')}
      confirmTitle={t('settings.scanLibraryForMissingTags')}
      startedMessage={t('settings.tagBackfillStarted')}
      load={api.tagBackfillStatus}
      start={() => api.startTagBackfill(false)}
      stop={api.stopTagBackfill}
      badges={(s, finished) => (
        <>
          <Badge variant="ok">
            {finished
              ? t('settings.lastRunStamped', { count: s.stamped })
              : t('settings.stampedCount', { count: s.stamped })}
          </Badge>
          <Badge>{t('settings.alreadyTaggedCount', { count: s.skipped })}</Badge>
          <Badge variant="warn">{t('settings.unmatchedCount', { count: s.noMatch })}</Badge>
          {s.failed > 0 && <Badge variant="bad">{t('settings.failedCount', { count: s.failed })}</Badge>}
        </>
      )}
    />
  )
}

function LyricsBackfillCard({ flash }: { flash: (msg: string) => void }) {
  const { t } = useTranslation()
  return (
    <BackfillCard<LyricsBackfillStatus>
      flash={flash}
      icon={MicVocal}
      title={t('settings.cardLyrics')}
      description={t('settings.lyricsBackfillDescription')}
      actionLabel={t('settings.backfillLyrics')}
      confirmTitle={t('settings.scanLibraryForMissingLyrics')}
      startedMessage={t('settings.lyricsBackfillStarted')}
      load={api.lyricsBackfillStatus}
      start={api.startLyricsBackfill}
      stop={api.stopLyricsBackfill}
      badges={(s, finished) => (
        <>
          <Badge variant="ok">
            {finished
              ? t('settings.lastRunLyricsAdded', { count: s.added })
              : t('settings.lyricsAddedCount', { count: s.added })}
          </Badge>
          {!!s.converted && <Badge variant="ok">{t('settings.lyricsConvertedCount', { count: s.converted })}</Badge>}
          <Badge>{t('settings.alreadyHaveLyricsCount', { count: s.skipped })}</Badge>
          <Badge>{t('settings.noAppleLyricsCount', { count: s.noLyrics })}</Badge>
          <Badge variant="warn">{t('settings.unmatchedCount', { count: s.noMatch })}</Badge>
          {s.failed > 0 && <Badge variant="bad">{t('settings.failedCount', { count: s.failed })}</Badge>}
        </>
      )}
    />
  )
}

function ArtistBackfillCard({ flash }: { flash: (msg: string) => void }) {
  const { t } = useTranslation()
  return (
    <BackfillCard<ArtistBackfillStatus>
      flash={flash}
      icon={Users}
      title={t('settings.cardArtistCredits')}
      description={t('settings.artistBackfillDescription')}
      actionLabel={t('settings.backfillArtists')}
      confirmTitle={t('settings.scanLibraryForArtistCredits')}
      startedMessage={t('settings.artistBackfillStarted')}
      load={api.artistBackfillStatus}
      start={api.startArtistBackfill}
      stop={api.stopArtistBackfill}
      badges={(s, finished) => (
        <>
          <Badge variant="ok">
            {finished
              ? t('settings.lastRunArtistsUpdated', { count: s.updated })
              : t('settings.artistsUpdatedCount', { count: s.updated })}
          </Badge>
          <Badge>{t('settings.alreadyCorrectCount', { count: s.skipped })}</Badge>
          <Badge variant="warn">{t('settings.unmatchedCount', { count: s.noMatch })}</Badge>
          {s.failed > 0 && <Badge variant="bad">{t('settings.failedCount', { count: s.failed })}</Badge>}
        </>
      )}
    />
  )
}
