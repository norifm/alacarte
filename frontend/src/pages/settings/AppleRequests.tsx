import { useCallback, useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useTranslation } from 'react-i18next'

import { api, type AppleStatus } from '../../api/client'
import { NumberRow, SwitchRow, Words, type Flash } from './rows'

export function AppleRequestRows({ flash }: { flash: Flash }) {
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
      flash(t('settings.errorPrefix', { message: err.message }))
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
      flash(t('settings.errorPrefix', { message: err.message }))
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
            <div className="group-row under">
              <Words
                label={
                  <span className={status.state === 'cooldown' ? 'text-rose-500' : status.state === 'probing' ? 'text-amber-500' : undefined}>
                    {status.state === 'cooldown'
                      ? t('settings.appleStatusCooldown', { time: wait })
                      : status.state === 'probing'
                        ? t('settings.appleStatusProbing')
                        : t('settings.appleStatusOk')}
                  </span>
                }
                sub={
                  <>
                    <span className="block">{t('settings.applePace', { seconds: (status.intervalMs / 1000).toFixed(1) })}</span>
                    <span className="block">{t('settings.appleQueued', status.queued)}</span>
                    {status.rateLimited24h > 0 && (
                      <span className="block text-amber-500">
                        {t('settings.appleRateLimited24h', { count: status.rateLimited24h })}
                      </span>
                    )}
                  </>
                }
              />
            </div>
            {status.learnedFloorMs > 0 && (
              <div className="group-row under">
                <Words label={t('settings.appleLearnedFloor', { seconds: (status.learnedFloorMs / 1000).toFixed(1) })} />
                <button type="button" className="pill small quiet" onClick={reset} disabled={busy}>
                  {t('settings.appleResetLearned')}
                </button>
              </div>
            )}
            <NumberRow label={t('settings.appleIntervalLabel')} min="0.1" max="30" step="0.1" value={form.interval}
              onChange={(e) => setForm({ ...form, interval: e.target.value })} {...numberProps} />
            <NumberRow label={t('settings.appleMinIntervalLabel')} min="0.1" max="30" step="0.1" value={form.min}
              onChange={(e) => setForm({ ...form, min: e.target.value })} {...numberProps} />
            <NumberRow label={t('settings.appleCooldownLabel')} min="1" max="240" step="1" value={form.cooldown}
              onChange={(e) => setForm({ ...form, cooldown: e.target.value })} {...numberProps} />
            <SwitchRow
              under
              label={t('settings.appleAdaptiveLabel')}
              checked={form.adaptive}
              onChange={(adaptive) => change({ adaptive })}
            />
            <SwitchRow
              under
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
