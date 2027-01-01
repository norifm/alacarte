import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '../../api/client'
import { Button } from '../../components/Button'
import { Input } from '../../components/Input'
import { Modal } from '../../components/Modal'
import { AppleAccountSection } from './AppleId'
import type { PageProps } from './pages'
import { Group, HintSlot, OpenRow, Words, type Flash } from './rows'

const PASSWORD_MIN = 12
const USERNAME_MIN = 2
const USERNAME_MAX = 32
const USERNAME_REGEX = /^[a-zA-Z0-9._-]+$/

export function AccountPage({ settings, reload, flash }: PageProps) {
  return (
    <>
      <AppleAccountSection settings={settings} onChange={reload} onFlash={flash} />
      <SignInSection onFlash={flash} />
    </>
  )
}

// Who is signed in to alacarte here. Each change is a dialog of its own, asking for the password.
function SignInSection({ onFlash }: { onFlash: Flash }) {
  const { t } = useTranslation()
  const [username, setUsername] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'username' | 'password' | 'revoke' | 'sign-out' | null>(null)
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

  const close = () => setDialog(null)

  return (
    <Group title={t('settings.cardAccount')}>
      {username && (
        <div className="group-row">
          <Words label={t('settings.signedInAs')} />
          <span className="value">{username}</span>
        </div>
      )}
      <OpenRow label={t('settings.changeUsername')} onClick={() => setDialog('username')} />
      <OpenRow label={t('settings.changePassword')} onClick={() => setDialog('password')} />
      <OpenRow label={t('settings.signOutOnAllDevices')} onClick={() => setDialog('revoke')} />
      <button type="button" className="group-row" aria-haspopup="dialog" onClick={() => setDialog('sign-out')}>
        <Words label={t('nav.signOut')} />
      </button>

      {dialog === 'username' && (
        <ChangeUsernameDialog
          currentUsername={username}
          onClose={close}
          onUpdated={(name) => {
            setUsername(name)
            onFlash(t('settings.usernameUpdated'))
          }}
        />
      )}
      {dialog === 'password' && (
        <ChangePasswordDialog onClose={close} onUpdated={() => onFlash(t('settings.passwordUpdated'))} />
      )}
      {dialog === 'revoke' && (
        <RevokeDialog onClose={close} onRevoked={() => onFlash(t('settings.signedOutOnAllOtherDevices'))} />
      )}
      <Modal
        open={dialog === 'sign-out'}
        onClose={() => !signingOut && close()}
        title={t('nav.confirmSignOut')}
        actions={
          <>
            <Button onClick={close} disabled={signingOut}>{t('nav.cancel')}</Button>
            <Button onClick={signOut} disabled={signingOut} autoFocus>
              {signingOut ? t('settings.signingOut') : t('nav.signOut')}
            </Button>
          </>
        }
      />
    </Group>
  )
}

function RevokeDialog({ onClose, onRevoked }: { onClose: () => void; onRevoked: () => void }) {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')
  const [revoking, setRevoking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!password || revoking) return
    setRevoking(true)
    setError(null)
    try {
      await api.authRevokeAll(password)
      onRevoked()
      onClose()
    } catch (err: any) {
      setError(err?.message || t('settings.failedToRevokeSessions'))
      setRevoking(false)
    }
  }

  return (
    <Modal
      open
      onClose={() => !revoking && onClose()}
      onSubmit={submit}
      title={t('settings.signOutOnAllDevices')}
      actions={
        <>
          <Button onClick={onClose} disabled={revoking}>{t('settings.cancel')}</Button>
          <Button type="submit" disabled={revoking || !password}>
            {revoking ? t('settings.revoking') : t('settings.confirmSignOutEverywhere')}
          </Button>
        </>
      }
    >
      <Input
        autoFocus
        type="password"
        aria-label={t('settings.currentPassword')}
        placeholder={t('settings.currentPassword')}
        value={password}
        onChange={(e) => {
          setPassword(e.target.value)
          if (error) setError(null)
        }}
        autoComplete="current-password"
        disabled={revoking}
      />
      <HintSlot hint={error ? { tone: 'error', text: error } : null} />
    </Modal>
  )
}

function ChangeUsernameDialog({
  currentUsername,
  onClose,
  onUpdated,
}: {
  currentUsername: string | null
  onClose: () => void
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
      onUpdated(res.username)
      onClose()
    } catch (e: any) {
      setErr(e?.message || t('settings.failedToChangeUsername'))
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open
      onClose={() => !submitting && onClose()}
      onSubmit={submit}
      title={t('settings.changeUsername')}
      actions={
        <>
          <Button onClick={onClose} disabled={submitting}>{t('settings.cancel')}</Button>
          <Button type="submit" disabled={!canSubmit}>
            {submitting ? t('settings.saving') : t('settings.changeUsername')}
          </Button>
        </>
      }
    >
      <Input
        autoFocus
        type="text"
        aria-label={t('settings.newUsername')}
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
        aria-invalid={(tooShort || tooLong || badChars)}
      />
      <Input
        type="password"
        aria-label={t('settings.currentPassword')}
        placeholder={t('settings.currentPassword')}
        value={pw}
        onChange={(e) => {
          setPw(e.target.value)
          if (err) setErr(null)
        }}
        autoComplete="current-password"
        disabled={submitting}
      />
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
    </Modal>
  )
}

function ChangePasswordDialog({ onClose, onUpdated }: { onClose: () => void; onUpdated: () => void }) {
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
      onUpdated()
      onClose()
    } catch (e: any) {
      setErr(e?.message || t('settings.failedToChangePassword'))
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open
      onClose={() => !submitting && onClose()}
      onSubmit={submit}
      title={t('settings.changePassword')}
      actions={
        <>
          <Button onClick={onClose} disabled={submitting}>{t('settings.cancel')}</Button>
          <Button type="submit" disabled={!canSubmit}>
            {submitting ? t('settings.saving') : t('settings.changePassword')}
          </Button>
        </>
      }
    >
      <Input
        autoFocus
        type="password"
        aria-label={t('settings.currentPassword')}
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
        aria-label={t('settings.newPassword')}
        placeholder={t('settings.newPassword')}
        value={next}
        onChange={(e) => {
          setNext(e.target.value)
          if (err) setErr(null)
        }}
        autoComplete="new-password"
        disabled={submitting}
        aria-invalid={tooShort}
      />
      <Input
        type="password"
        aria-label={t('settings.confirmNewPassword')}
        placeholder={t('settings.confirmNewPassword')}
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        autoComplete="new-password"
        disabled={submitting}
        aria-invalid={mismatch}
      />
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
    </Modal>
  )
}
