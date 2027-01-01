import { useTranslation } from 'react-i18next'

import type { PublicSettings } from '../../api/client'
import { SeasonMark } from '../../components/SeasonMark'
import { useLook } from '../../hooks/useSeasons'
import { SUPPORTED_LANGUAGES, LANGUAGE_NATIVE_LABELS } from '../../i18n'
import { cx } from '../../lib/cx'
import { calendarNow, seasonTiles, setLook } from '../../lib/seasons'
import type { PageProps } from './pages'
import { ChoicesRow, Group, SelectRow, SwitchRow } from './rows'

// The look, as nori's Appearance has it: the four season tiles (each its season's paper with its kanji in
// its accent and its name under it, the one worn ringed in that accent; picking one stops following the
// calendar), Follow the calendar, then System, Day, Night or Midnight.
export function AppearancePage({ settings, update }: PageProps) {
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
    <>
      <section>
        <h2 className="group-label">{t('settings.season')}</h2>
        <div className="season-tiles" role="radiogroup" aria-label={t('settings.season')}>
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
                <span className="max-w-full truncate text-xs font-medium leading-5">{t(`settings.seasons.${tile.season}`)}</span>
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
        </div>
      </section>
      <Group title={t('settings.theme')}>
        <ChoicesRow
          label={t('settings.appearance')}
          value={look.appearance}
          options={(['system', 'day', 'night', 'midnight'] as const).map((id) => ({
            value: id,
            label: t(`settings.appearances.${id}`),
          }))}
          onChange={(appearance) => set({ appearance })}
        />
        <SelectRow
          label={t('settings.language')}
          value={settings.uiLanguage}
          options={[
            { value: 'system', label: t('settings.followSystemDefault') },
            ...SUPPORTED_LANGUAGES.map((code) => ({ value: code, label: LANGUAGE_NATIVE_LABELS[code] })),
          ]}
          onChange={(v) => update({ uiLanguage: v as PublicSettings['uiLanguage'] })}
        />
      </Group>
    </>
  )
}
