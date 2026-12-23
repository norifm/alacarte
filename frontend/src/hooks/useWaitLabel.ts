import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

// "12 min" / "40 s" for a wait that ends at `until` (epoch ms).
export function useWaitLabel(until: number | null | undefined) {
  const { t } = useTranslation()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!until) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [until])
  if (!until) return null
  const seconds = Math.max(0, Math.round((until - now) / 1000))
  return seconds >= 90
    ? t('settings.timeMinutes', { count: Math.round(seconds / 60) })
    : t('settings.timeSeconds', { count: seconds })
}
