import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, type PublicSettings } from '../../api/client'
import type { PageProps } from './pages'
import { ActionsRow, BlockRow, FieldRow, Group, SwitchRow, type Flash } from './rows'

export function IntegrationsPage({ settings, fresh, reload, flash }: PageProps) {
  // Both start from what is saved, so they start again once it has been read.
  return (
    <>
      <NavidromeForm key={`navidrome-${fresh}`} settings={settings} onChange={reload} onFlash={flash} />
      <OctoIntegrationForm key={`octo-${fresh}`} settings={settings} onChange={reload} onFlash={flash} />
    </>
  )
}

function NavidromeForm({ settings, onChange, onFlash }: { settings: PublicSettings; onChange: () => void; onFlash: Flash }) {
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
      onFlash(t('settings.errorPrefix', { message: err.message }))
    }
  }

  return (
    <Group title="Navidrome">
      <form onSubmit={save}>
        <SwitchRow
          label={t('settings.enableNavidromeScan')}
          sub={enabled && !settings.hasNavidromeCreds ? t('settings.noNavidromeCredsStored') : undefined}
          checked={enabled}
          onChange={setEnabled}
        />
        {enabled && (
          <>
            <FieldRow label={t('settings.navidromeUrl')} type="url" value={url} onChange={(e) => setUrl(e.target.value)} />
            <FieldRow label={t('settings.username')} type="text" autoComplete="username" autoCapitalize="none" value={user} onChange={(e) => setUser(e.target.value)} />
            <FieldRow
              label={t('settings.password')}
              type="password"
              autoComplete="current-password"
              placeholder={settings.hasNavidromeCreds ? '••••••••' : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </>
        )}
        <ActionsRow>
          <button type="submit" className="pill small quiet">{t('settings.saveNavidromeSettings')}</button>
        </ActionsRow>
      </form>
    </Group>
  )
}

const OCTO_FIESTA_URL = 'https://github.com/filipton/octo-fiesta'

function OctoIntegrationForm({ settings, onChange, onFlash }: { settings: PublicSettings; onChange: () => void; onFlash: Flash }) {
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
      onFlash(t('settings.errorPrefix', { message: err.message }))
    }
  }

  const loadToken = async () => token ?? (await api.octoIntegrationToken()).token

  const reveal = async () => {
    try {
      if (!shown) setToken(await loadToken())
      setShown(!shown)
    } catch (err: any) {
      onFlash(t('settings.errorPrefix', { message: err.message }))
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
        onFlash(t('settings.copyBlocked'))
      }
    } catch (err: any) {
      onFlash(t('settings.errorPrefix', { message: err.message }))
    }
  }

  const regenerate = async () => {
    try {
      const r = await api.regenerateOctoIntegrationToken()
      setToken(r.token)
      setShown(true)
      onFlash(t('settings.newTokenRegenerated'))
    } catch (err: any) {
      onFlash(t('settings.errorPrefix', { message: err.message }))
    }
  }

  return (
    <Group title="octo-fiesta">
      <SwitchRow
        label={t('settings.letOctoFiestaUseAlacarte')}
        sub={
          <>
            <a href={OCTO_FIESTA_URL} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {t('settings.octoFiestaLinkText')}
            </a>{' '}
            {t('settings.octoFiestaDescription')}
          </>
        }
        checked={enabled}
        onChange={toggle}
      />
      {enabled && (
        <>
          <BlockRow>
            <div className="sub">{t('settings.octoFiestaSetupHint')}</div>
            <pre className="log select-all">
{`AppleMusic__AlacarteUrl=${alacarteUrl}
AppleMusic__AlacarteMusicPath=/alacarte-music
AppleMusic__ApiToken=${shown && token ? token : '••••••••••••••••'}`}
            </pre>
          </BlockRow>
          <ActionsRow>
            <button type="button" className="pill small quiet" onClick={reveal}>{shown ? t('settings.hideToken') : t('settings.showToken')}</button>
            <button type="button" className="pill small quiet" onClick={copy}>{t('settings.copyToken')}</button>
            <button type="button" className="pill small quiet" onClick={regenerate}>{t('settings.regenerateToken')}</button>
          </ActionsRow>
        </>
      )}
    </Group>
  )
}
