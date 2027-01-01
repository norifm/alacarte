import { useEffect, useState } from 'react'
import { NavArrowDown as ChevronDown, NavArrowUp as ChevronUp } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { api, type PublicSettings } from '../../api/client'
import { Button } from '../../components/Button'
import { Input } from '../../components/Input'
import { Modal } from '../../components/Modal'
import { useEventStream } from '../../hooks/useEventStream'
import i18n from '../../i18n'
import { BlockRow, Group, OpenRow, Words, type Flash } from './rows'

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

type Dialog = 'sign-in' | 'remove' | 'token'

/** The Apple account music is downloaded with. Each change is a dialog of its own. */
export function AppleAccountSection({ settings, onChange, onFlash }: { settings: PublicSettings; onChange: () => void; onFlash: Flash }) {
  const { t } = useTranslation()
  const [dialog, setDialog] = useState<Dialog | null>(null)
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
    }
    if (data.phase === 'ready') {
      setError(null)
      setFailureTail([])
      setShowFailureTail(false)
      onChange()
    }
  })

  // A sign-in started before this page was opened is still going.
  useEffect(() => {
    api
      .appleLoginStatus()
      .then((s) => {
        if (!s.inProgress) return
        setPhase((now) => (now === 'idle' ? (s.status.phase as LoginPhase) : now))
        if (s.status.phase === '2fa-required') setShowTwoFa(true)
      })
      .catch(() => {})
  }, [])

  const busy = phase !== 'idle' && phase !== 'ready' && phase !== 'failed'

  const signIn = async (email: string, password: string) => {
    setDialog(null)
    setError(null)
    setFailureTail([])
    setShowFailureTail(false)
    setPhase('preparing')
    try {
      const r = await api.saveAppleCreds(email, password, true)
      if (!r.loginStarted) {
        setError(r.loginError || t('settings.couldNotStartSignIn'))
        setPhase('failed')
      }
      onChange()
    } catch (err: any) {
      setError(err?.message || t('settings.failed'))
      setPhase('failed')
    }
  }

  const clear = async () => {
    setDialog(null)
    try {
      await api.clearAppleCreds()
      setPhase('idle')
      setError(null)
      onChange()
    } catch (err: any) {
      setError(err?.message || t('settings.failed'))
    }
  }

  const retryLogin = async () => {
    setError(null)
    setPhase('preparing')
    try {
      await api.runAppleLogin()
    } catch (err: any) {
      setError(err?.message || t('settings.failed'))
      setPhase('failed')
    }
  }

  const cancel = async () => {
    try {
      await api.cancelAppleLogin()
    } finally {
      setPhase('idle')
      setShowTwoFa(false)
    }
  }

  const hardBlocked = Boolean(settings.hardBlockReason)

  const state = error ? (
    <span className="text-rose-500">
      {error}{' '}
      <a
        href="https://github.com/sosjalapeno/alacarte#sign-in-troubleshooting"
        target="_blank"
        rel="noopener noreferrer"
        className="whitespace-nowrap text-quiet underline underline-offset-2"
      >
        {t('settings.troubleshooting')}
      </a>
    </span>
  ) : busy ? (
    phaseLabel(phase)
  ) : undefined

  return (
    <Group title={t('settings.appleId')}>
      {hardBlocked && (
        <BlockRow>
          <span className="text-rose-500">{t('settings.appleAccountLocked')}</span>
          <div className="sub !text-ink">{settings.hardBlockReason}</div>
          <ol className="sub list-decimal space-y-1 pl-5">
            <li>
              {t('settings.resetPasswordAt')}{' '}
              <a href="https://iforgot.apple.com" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">iforgot.apple.com</a>.
            </li>
            <li>{t('settings.signInOnTrustedDevice')}</li>
            <li>{t('settings.waitThenClear', { clear: t('settings.removeAppleId') })}</li>
          </ol>
          <p className="sub">{t('settings.lockoutWarning')}</p>
        </BlockRow>
      )}
      <div className="group-row" role="status">
        <Words label={settings.hasAppleCreds ? t('settings.signedInAs') : t('settings.notSignedIn')} sub={state} />
        {busy ? (
          <button type="button" className="pill small quiet" onClick={cancel}>{t('settings.cancel')}</button>
        ) : (
          settings.hasAppleCreds && <span className="value">{settings.appleEmailMasked}</span>
        )}
      </div>
      {phase === 'failed' && failureTail.length > 0 && (
        <>
          <div className="group-row">
            <button
              type="button"
              aria-expanded={showFailureTail}
              onClick={() => setShowFailureTail((v) => !v)}
              className="flex flex-1 items-center gap-1.5 text-left"
            >
              {t('settings.showWrapperLog')}
              {showFailureTail ? <ChevronUp className="h-5 w-5 text-quiet" /> : <ChevronDown className="h-5 w-5 text-quiet" />}
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(failureTail.join('\n'))
                } catch { }
              }}
              className="pill small quiet"
            >
              {t('settings.copy')}
            </button>
          </div>
          {showFailureTail && (
            <BlockRow>
              {/* Backend already redacts Apple email/password to [redacted-email]/[redacted-password]. */}
              <pre className="log max-h-52">{failureTail.join('\n')}</pre>
            </BlockRow>
          )}
        </>
      )}
      {!busy && !hardBlocked && settings.hasAppleCreds && (
        <button type="button" className="group-row" onClick={retryLogin}>
          <Words label={t('settings.signInAgain')} />
        </button>
      )}
      {!busy && !hardBlocked && (
        <OpenRow
          label={settings.hasAppleCreds ? t('settings.useAnotherAppleId') : t('settings.signIn')}
          onClick={() => setDialog('sign-in')}
        />
      )}
      {!busy && settings.hasAppleCreds && (
        <OpenRow label={t('settings.removeAppleId')} onClick={() => setDialog('remove')} />
      )}
      <OpenRow
        label={t('settings.cardMediaUserToken')}
        sub={t('settings.mediaTokenUse')}
        value={settings.hasMediaUserToken ? t('settings.stored') : t('settings.notSet')}
        onClick={() => setDialog('token')}
      />
      {dialog === 'sign-in' && <SignInDialog onClose={() => setDialog(null)} onSubmit={signIn} />}
      {dialog === 'token' && (
        <MediaUserTokenDialog
          stored={settings.hasMediaUserToken}
          onClose={() => setDialog(null)}
          onChange={onChange}
          onFlash={onFlash}
        />
      )}
      <Modal
        open={dialog === 'remove'}
        onClose={() => setDialog(null)}
        title={t('settings.removeAppleIdTitle')}
        actions={
          <>
            <Button onClick={() => setDialog(null)}>{t('settings.cancel')}</Button>
            <Button onClick={clear}>{t('settings.remove')}</Button>
          </>
        }
      >
        <p>{t('settings.removeAppleIdBody')}</p>
      </Modal>
      {showTwoFa && <TwoFaModal onClose={() => setShowTwoFa(false)} onCancel={cancel} />}
    </Group>
  )
}

function SignInDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: (email: string, password: string) => void }) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  return (
    <Modal
      open
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault()
        if (email && password) onSubmit(email, password)
      }}
      title={t('settings.signInTitle')}
      actions={
        <>
          <Button onClick={onClose}>{t('settings.cancel')}</Button>
          <Button type="submit" disabled={!email || !password}>{t('settings.signIn')}</Button>
        </>
      }
    >
      <Input
        autoFocus
        type="email"
        autoComplete="username"
        aria-label={t('settings.appleIdEmail')}
        placeholder={t('settings.appleIdEmail')}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Input
        type="password"
        autoComplete="current-password"
        aria-label={t('settings.password')}
        placeholder={t('settings.password')}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
    </Modal>
  )
}

function TwoFaModal({ onClose, onCancel }: { onClose: () => void; onCancel: () => void }) {
  const { t } = useTranslation()
  const [code, setCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState<string | null>(null)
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
    <Modal
      open
      onClose={onCancel}
      onSubmit={submit}
      title={t('settings.twoFactorCode')}
      actions={
        <>
          <Button onClick={onCancel} disabled={submitting}>{t('settings.cancelSignIn')}</Button>
          <Button type="submit" disabled={submitting || code.length !== 6}>
            {submitting ? t('settings.verifying') : t('settings.verify')}
          </Button>
        </>
      }
    >
      <p>{t('settings.twoFactorCodeHelp')}</p>
      <Input
        autoFocus
        aria-label={t('settings.twoFactorCode')}
        inputMode="numeric"
        pattern="\d*"
        autoComplete="one-time-code"
        maxLength={6}
        placeholder="••••••"
        className="text-center !text-xl tracking-[0.5em]"
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        disabled={submitting}
      />
      {err && <p className="!text-rose-500">{err}</p>}
    </Modal>
  )
}

function MediaUserTokenDialog({ stored, onClose, onChange, onFlash }: {
  stored: boolean
  onClose: () => void
  onChange: () => void
  onFlash: Flash
}) {
  const { t } = useTranslation()
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      onFlash(done)
      onChange()
      onClose()
    } catch (err: any) {
      setError(err?.message || t('settings.failed'))
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault()
        if (token) void run(() => api.saveMediaUserToken(token), t('settings.saved'))
      }}
      title={t('settings.cardMediaUserToken')}
      actions={
        <>
          {stored && (
            <Button className="mr-auto" disabled={busy} onClick={() => void run(api.clearMediaUserToken, t('settings.cleared'))}>
              {t('settings.remove')}
            </Button>
          )}
          <Button onClick={onClose}>{t('settings.cancel')}</Button>
          <Button type="submit" disabled={busy || !token}>{t('settings.save')}</Button>
        </>
      }
    >
      <p>
        {t('settings.mediaTokenHelpPre')}{' '}
        <a href="https://music.apple.com" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">music.apple.com</a>
        {t('settings.mediaTokenHelpPost')}
      </p>
      <Input
        autoFocus
        type="password"
        autoComplete="off"
        aria-label={t('settings.pasteMediaToken')}
        placeholder={t('settings.pasteMediaToken')}
        value={token}
        onChange={(e) => setToken(e.target.value)}
      />
      {error && <p role="alert" className="!text-rose-500">{error}</p>}
    </Modal>
  )
}
