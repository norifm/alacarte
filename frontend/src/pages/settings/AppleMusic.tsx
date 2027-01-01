import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '../../api/client'
import { AppleRequestRows } from './AppleRequests'
import type { PageProps } from './pages'
import { ChoicesRow, Group, SelectRow, SwitchRow } from './rows'

export function AppleMusicPage({ settings, update, flash }: PageProps) {
  const { t, i18n } = useTranslation()
  const [storefronts, setStorefronts] = useState<Array<{ id: string; name: string }>>([])

  const uiLang = i18n.resolvedLanguage || 'en'
  useEffect(() => {
    api
      .storefronts(uiLang)
      .then((r) => setStorefronts(r.storefronts))
      .catch(() => { })
  }, [uiLang])

  return (
    <>
      <Group title={t('settings.cardCatalog')}>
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
      </Group>
      <Group title={t('settings.cardAppleApi')}>
        <AppleRequestRows flash={flash} />
      </Group>
    </>
  )
}
