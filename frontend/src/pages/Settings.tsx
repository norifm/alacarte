import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, CoffeeCup, NavArrowRight as ChevronRight, Search } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { api, type PublicSettings } from '../api/client'
import { ChoiceRow } from '../components/ChoiceRow'
import { Empty } from '../components/Empty'
import { useFind } from '../components/FindField'
import { PageTitle } from '../components/PageTitle'
import { setAppSettingsCache, useAppSettings } from '../hooks/useAppSettings'
import { useWide } from '../hooks/useWide'
import { cx } from '../lib/cx'
import { PAGES, SUPPORT } from './settings/pages'

// Settings, as nori's: on a wide window the categories are a rail at the left of the one open (a row under
// the title where the rail doesn't fit), on a phone a list that opens each as a page of its own.
export function SettingsPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const wide = useWide()
  const { category } = useParams()
  const asked = PAGES.find((p) => p.id === category)
  const shown = asked ?? (wide ? PAGES[0] : undefined)

  const kept = useAppSettings()
  const [loaded, setLoaded] = useState<PublicSettings | null>(null)
  const settings = loaded ?? kept
  const [message, setMessage] = useState<string | null>(null)
  const flashTimeoutRef = useRef<number | null>(null)

  const [query, setQuery] = useState('')
  const find = useFind({ value: query, onChange: setQuery, label: t('settings.find') })
  // A phone finds from the list alone.
  const looked = wide || !shown ? query.trim() : ''

  // A category once opened stays, hidden: what was typed on it and a sign-in under way live in it.
  const [visited, setVisited] = useState<string[]>([])
  if (shown && !visited.includes(shown.id)) setVisited([...visited, shown.id])

  useEffect(() => setQuery(''), [category])

  const reload = () =>
    api
      .settings()
      .then((s) => {
        setLoaded(s)
        setAppSettingsCache(s)
      })
      .catch(() => { })
  useEffect(() => {
    reload()
  }, [])

  useEffect(() => {
    return () => {
      if (flashTimeoutRef.current) {
        window.clearTimeout(flashTimeoutRef.current)
      }
    }
  }, [])

  const flash = (msg: string) => {
    if (flashTimeoutRef.current) {
      window.clearTimeout(flashTimeoutRef.current)
    }
    setMessage(msg)
    flashTimeoutRef.current = window.setTimeout(() => {
      setMessage(null)
      flashTimeoutRef.current = null
    }, 2500)
  }

  const update = async (patch: Partial<PublicSettings>) => {
    if (!settings) return
    setLoaded({ ...settings, ...patch } as PublicSettings)
    try {
      const next = await api.saveSettings(patch)
      setLoaded(next)
      setAppSettingsCache(next)
      flash(t('settings.saved'))
    } catch (err: any) {
      flash(t('settings.errorPrefix', { message: err.message }))
      // Show what is saved again, not what was asked for.
      reload()
    }
  }

  const row = (page: (typeof PAGES)[number], line: string) => (
    <Link key={page.id} to={`/settings/${page.id}`} className="group-row" onClick={() => setQuery('')}>
      <page.icon />
      <span className="words">
        <span>{t(page.titleKey)}</span>
        <span className="sub">{line}</span>
      </span>
      <ChevronRight className="chevron" aria-hidden />
    </Link>
  )

  const support = { href: SUPPORT.url, target: '_blank', rel: 'noopener noreferrer' }
  const supportRow = (
    <a key="support" {...support} className="group-row">
      <CoffeeCup />
      <span className="words">
        <span>{t('settings.support')}</span>
        <span className="sub">{SUPPORT.name}</span>
      </span>
      <ChevronRight className="chevron" aria-hidden />
    </a>
  )

  const words = looked.toLocaleLowerCase().split(/\s+/)
  const has = (text: string) => words.every((word) => text.toLocaleLowerCase().includes(word))
  const results = PAGES.flatMap((page) => {
    const found = page.words.map((key) => t(key)).find(has)
    return found || has(t(page.titleKey)) || has(t(page.lineKey)) ? [row(page, found ?? t(page.lineKey))] : []
  })
  if (has(t('settings.support')) || has(SUPPORT.name)) results.push(supportRow)

  return (
    <div className="settings">
      <AnimatePresence>
        {message && (
          <motion.div
            key="settings-flash"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="messages"
            role="status"
          >
            <div className="message min-h-10 !pr-[18px]">{message}</div>
          </motion.div>
        )}
      </AnimatePresence>

      {!wide && shown && (
        <button
          type="button"
          aria-label={t('nav.back')}
          data-hint=""
          onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/settings', { replace: true }))}
          className="glyph mobile-back z-10 -ml-3"
        >
          <ArrowLeft className="h-[22px] w-[22px]" />
        </button>
      )}
      <PageTitle aside={wide ? find.field : !shown && find.glyph} line={!wide && !shown && find.line}>
        {wide || !shown ? t('nav.settings') : t(shown.titleKey)}
      </PageTitle>

      <div className="settings-body">
        {wide && !looked && (
          <>
            <nav className="settings-tabs" aria-label={t('nav.settings')}>
              <ChoiceRow className="flex flex-wrap gap-1">
                {PAGES.map((page) => (
                  <Link
                    key={page.id}
                    to={`/settings/${page.id}`}
                    className={cx('chip', page === shown && 'on')}
                    aria-current={page === shown ? 'page' : undefined}
                  >
                    <span>{t(page.titleKey)}</span>
                  </Link>
                ))}
                <a {...support} className="chip">
                  <span>{t('settings.support')}</span>
                </a>
              </ChoiceRow>
            </nav>
            <nav className="settings-rail" aria-label={t('nav.settings')}>
              {PAGES.map((page) => (
                <Link key={page.id} to={`/settings/${page.id}`} aria-current={page === shown ? 'page' : undefined}>
                  {t(page.titleKey)}
                </Link>
              ))}
              <a {...support}>{t('settings.support')}</a>
            </nav>
          </>
        )}
        <div key="column" className="settings-column">
          {looked ? (
            results.length > 0 ? (
              <div className="grouped settings-list">{results}</div>
            ) : (
              <Empty icon={Search} title={t('search.nothingFound')} body={t('settings.nothingFound', { query: looked })} />
            )
          ) : (
            !shown && (
              <div className="grouped settings-list">
                {PAGES.map((page) => row(page, t(page.lineKey)))}
                {supportRow}
              </div>
            )
          )}
          {settings &&
            visited.map((id) => {
              const { Page } = PAGES.find((p) => p.id === id)!
              return (
                <div key={id} hidden={id !== shown?.id || looked !== ''}>
                  <Page settings={settings} fresh={loaded !== null} update={update} reload={reload} flash={flash} />
                </div>
              )
            })}
        </div>
      </div>
    </div>
  )
}
