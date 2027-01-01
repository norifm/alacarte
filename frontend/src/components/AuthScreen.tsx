import { forwardRef, useEffect, useRef, useState } from 'react'
import { Eye, EyeClosed as EyeOff } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { Button } from './Button'
import { Input } from './Input'
import { api, HttpError, setSetupToken } from '../api/client'
import { cx } from '../lib/cx'

type Mode = 'login' | 'setup'
type HintTone = 'dim' | 'warn' | 'error'

const TONE_COLOR: Record<HintTone, string> = {
  dim: 'text-quiet',
  warn: 'text-quiet',
  error: 'text-rose-500',
}

type Props = {
  mode: Mode
  minPasswordLength: number
  usernameMinLength: number
  usernameMaxLength: number
  requiresSetupToken?: boolean
  onAuthenticated: () => void
}

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]+$/

export function AuthScreen({
  mode,
  minPasswordLength,
  usernameMinLength,
  usernameMaxLength,
  requiresSetupToken = false,
  onAuthenticated,
}: Props) {
  const { t } = useTranslation()
  const [setupTokenInput, setSetupTokenInput] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const usernameRef = useRef<HTMLInputElement | null>(null)
  const passwordRef = useRef<HTMLInputElement | null>(null)
  const setupTokenRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (mode === 'setup' && requiresSetupToken) {
      setupTokenRef.current?.focus()
      return
    }
    usernameRef.current?.focus()
  }, [mode, requiresSetupToken])

  const isSetup = mode === 'setup'
  const trimmedUser = username.trim()
  const usernameLengthBad =
    trimmedUser.length > 0 &&
    (trimmedUser.length < usernameMinLength || trimmedUser.length > usernameMaxLength)
  const usernameCharsBad =
    trimmedUser.length > 0 && !usernameLengthBad && !USERNAME_PATTERN.test(trimmedUser)
  const usernameValid =
    trimmedUser.length >= usernameMinLength &&
    trimmedUser.length <= usernameMaxLength &&
    USERNAME_PATTERN.test(trimmedUser)
  const usernameInvalid = isSetup && (usernameLengthBad || usernameCharsBad)
  const tooShort = isSetup && password.length > 0 && password.length < minPasswordLength
  const mismatch = isSetup && confirm.length > 0 && confirm !== password
  const setupTokenRequired = isSetup && requiresSetupToken
  const setupTokenMissing = setupTokenRequired && setupTokenInput.trim().length === 0
  const canSubmit = isSetup
    ? (!setupTokenRequired || !setupTokenMissing) &&
      usernameValid &&
      password.length >= minPasswordLength &&
      confirm === password &&
      !submitting
    : trimmedUser.length > 0 && password.length > 0 && !submitting

  const hint: { tone: HintTone; text: string } | null = error
    ? { tone: 'error', text: error }
    : isSetup && usernameLengthBad
      ? {
          tone: 'warn',
          text: t('authScreen.usernameLengthHint', {
            min: usernameMinLength,
            max: usernameMaxLength,
          }),
        }
      : isSetup && usernameCharsBad
        ? {
            tone: 'warn',
            text: t('authScreen.usernameCharsHint'),
          }
        : isSetup && tooShort
          ? { tone: 'warn', text: t('authScreen.passwordTooShortHint', { min: minPasswordLength }) }
          : setupTokenMissing
            ? { tone: 'warn', text: t('authScreen.setupTokenRequiredHint') }
          : isSetup && mismatch
            ? { tone: 'warn', text: t('authScreen.passwordMismatchHint') }
            : isSetup && password.length === 0
              ? {
                  tone: 'dim',
                  text: t('authScreen.pickUsernamePasswordHint', { min: minPasswordLength }),
                }
              : null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSubmit) {
      if (!submitting) (trimmedUser ? passwordRef : usernameRef).current?.focus()
      return
    }
    setError(null)
    setSubmitting(true)
    try {
      if (isSetup) {
        setSetupToken(setupTokenInput.trim() || null)
        await api.authSetup(trimmedUser, password)
        setSetupToken(null)
      } else {
        await api.authLogin(trimmedUser, password)
      }
      onAuthenticated()
    } catch (err) {
      let message =
        err instanceof HttpError
          ? err.message
          : err instanceof Error
            ? err.message
            : t('authScreen.genericError')
      if (err instanceof HttpError && err.status === 429) {
        if (typeof err.lockedUntil === 'number') {
          message = t('authScreen.tooManyAttemptsLockedUntil', {
            time: new Date(err.lockedUntil).toLocaleTimeString(),
          })
        } else if (typeof err.retryAfter === 'number') {
          message = t('authScreen.tooManyAttemptsRetryIn', {
            seconds: Math.max(1, Math.ceil(err.retryAfter)),
          })
        } else {
          message = t('authScreen.tooManyAttemptsWait')
        }
      }
      setError(message)
      setSubmitting(false)
      if (isSetup) {
        setSetupToken(null)
      }
    }
  }

  const edited = (set: (value: string) => void) => (value: string) => {
    set(value)
    if (error) setError(null)
  }
  const plain = { spellCheck: false, autoCapitalize: 'none', autoCorrect: 'off', disabled: submitting }

  return (
    <div className="fixed inset-0 overflow-y-auto">
      <form onSubmit={handleSubmit} className="gate">
        <h1>{isSetup ? t('authScreen.createAccountTitle') : 'alacarte'}</h1>
        {setupTokenRequired && (
          <Input
            ref={setupTokenRef}
            type="text"
            aria-label={t('authScreen.setupTokenLabel')}
            placeholder={t('authScreen.setupTokenLabel')}
            value={setupTokenInput}
            onChange={(e) => edited(setSetupTokenInput)(e.target.value)}
            autoComplete="off"
            {...plain}
          />
        )}
        <Input
          ref={usernameRef}
          type="text"
          aria-label={t('authScreen.usernameLabel')}
          placeholder={t('authScreen.usernameLabel')}
          value={username}
          onChange={(e) => edited(setUsername)(e.target.value)}
          autoComplete="username"
          aria-invalid={usernameInvalid || (!isSetup && !!error)}
          {...plain}
        />
        <PasswordField
          ref={passwordRef}
          label={t('authScreen.passwordLabel')}
          value={password}
          onChange={edited(setPassword)}
          show={showPassword}
          toggleShow={() => setShowPassword((s) => !s)}
          autoComplete={isSetup ? 'new-password' : 'current-password'}
          disabled={submitting}
          invalid={tooShort || (!isSetup && !!error)}
        />
        {isSetup && (
          <PasswordField
            label={t('authScreen.confirmPasswordLabel')}
            value={confirm}
            onChange={setConfirm}
            show={showConfirm}
            toggleShow={() => setShowConfirm((s) => !s)}
            autoComplete="new-password"
            disabled={submitting}
            invalid={mismatch}
          />
        )}
        <Button type="submit" variant="primary" disabled={isSetup ? !canSubmit : submitting}>
          {submitting
            ? isSetup
              ? t('authScreen.creatingAccount')
              : t('authScreen.signingIn')
            : isSetup
              ? t('authScreen.createAccountButton')
              : t('authScreen.signInButton')}
        </Button>
        {hint && (
          <p role={hint.tone === 'error' ? 'alert' : 'status'} className={cx('text-[13px] leading-5', TONE_COLOR[hint.tone])}>
            {hint.text}
          </p>
        )}
        <a
          href="https://github.com/sosjalapeno/alacarte/blob/main/README.md"
          target="_blank"
          rel="noopener noreferrer"
          className="text-action self-center"
        >
          {t('authScreen.readmeLinkText')}
        </a>
      </form>
    </div>
  )
}

type PasswordFieldProps = {
  label: string
  value: string
  onChange: (v: string) => void
  show: boolean
  toggleShow: () => void
  autoComplete: string
  disabled?: boolean
  invalid?: boolean
}

const PasswordField = forwardRef<HTMLInputElement, PasswordFieldProps>(
  ({ label, value, onChange, show, toggleShow, autoComplete, disabled, invalid }, ref) => {
    const { t } = useTranslation()
    const Glyph = show ? EyeOff : Eye
    return (
      <div className="relative">
        <Input
          ref={ref}
          type={show ? 'text' : 'password'}
          aria-label={label}
          placeholder={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          disabled={disabled}
          aria-invalid={invalid}
          className="!pr-11 md:!pr-9"
        />
        <button
          type="button"
          onClick={toggleShow}
          tabIndex={-1}
          aria-label={show ? t('authScreen.hidePassword') : t('authScreen.showPassword')}
          className="absolute inset-y-0 right-0 grid w-11 place-items-center text-quiet hover:text-ink md:w-9"
        >
          <Glyph className="h-[18px] w-[18px]" />
        </button>
      </div>
    )
  },
)
PasswordField.displayName = 'PasswordField'
