import { useEffect, useState } from 'react'
import { NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  Cloud,
  PagePlus as FileUp,
  HomeSimple as HomeIcon,
  AlbumList as LibraryIcon,
  Search as SearchIcon,
  Settings as Settings2,
  UserBadgeCheck as UserRoundCheck,
  Xmark as X,
} from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { HealthGlyph, HealthRow } from './HealthPill'
import type { HealthReport } from '../api/client'
import { cx } from '../lib/cx'
import { prefetchRoute } from '../lib/prefetch'

type Props = {
  health: HealthReport | null
  loading: boolean
}

type Tab = { to: string; end?: boolean; icon: React.ComponentType<{ className?: string }>; label: string }

export function BackButton({ mobile = false }: { mobile?: boolean }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const home = useLocation().pathname === '/'
  return (
    <button
      type="button"
      aria-label={t('nav.back')}
      data-hint=""
      disabled={home}
      onClick={() => window.history.state?.idx > 0 ? navigate(-1) : navigate('/', { replace: true })}
      className={cx(
        'glyph hover:enabled:bg-[var(--hover)]',
        mobile ? 'mobile-back z-10 -ml-3 md:hidden' : 'h-9 w-9 disabled:opacity-30',
      )}
    >
      <ArrowLeft className={mobile ? 'h-[22px] w-[22px]' : 'h-[18px] w-[18px]'} />
    </button>
  )
}

// The chrome, as nori's: one outlined pill floating over the page, which scrolls under it and shows
// blurred inside. On a wide window it runs along the top (the sections, the current one in the accent,
// then search, the status and Settings); on a phone it sits at the bottom, the status over the tabs in
// the same outline.
export function TopBar({ health, loading }: Props) {
  const { t } = useTranslation()

  const tabs: Tab[] = [
    { to: '/', end: true, icon: HomeIcon, label: t('nav.home') },
    { to: '/library', icon: LibraryIcon, label: t('nav.downloads') },
    { to: '/cloud-library', icon: Cloud, label: t('nav.appleMusic') },
    { to: '/imports', icon: FileUp, label: t('nav.imports') },
    { to: '/following', icon: UserRoundCheck, label: t('nav.following') },
  ]

  // The very right of the bar opens Settings, lit while it is open.
  const settings = (
    <NavLink
      to="/settings"
      onMouseEnter={() => prefetchRoute('/settings')}
      onFocus={() => prefetchRoute('/settings')}
      className={({ isActive }) => cx('glyph quiet h-9 w-9', isActive && 'on')}
      aria-label={t('nav.settings')}
      data-hint=""
    >
      <Settings2 className="h-5 w-5" />
    </NavLink>
  )

  return (
    <>
      <div className="edge" aria-hidden />

      {/* A wide window: the bar along the top. */}
      <header className="chrome top-pill fixed left-[calc(50%-var(--scrollbar,0px)/2)] top-3 z-30 hidden h-12 w-[min(var(--column),calc(100%-32px-var(--scrollbar,0px)))] -translate-x-1/2 items-center gap-0.5 rounded-full px-2 md:flex">
        <BackButton />
        <nav className="flex min-w-max flex-1 items-center gap-0.5" aria-label={t('nav.browse')}>
          {tabs.map((tab, i) => (
            <span key={tab.to} className="contents">
              <NavLink
                to={tab.to}
                end={tab.end}
                data-hint=""
                aria-label={tab.label}
                onMouseEnter={() => prefetchRoute(tab.to)}
                onFocus={() => prefetchRoute(tab.to)}
                className={({ isActive }) =>
                  cx(
                    'top-tab flex h-9 items-center gap-[7px] whitespace-nowrap rounded-full px-3 text-[13px] hover:bg-[var(--hover)] hover:text-ink active:bg-[var(--press)]',
                    isActive && '!text-accent font-bold',
                  )
                }
              >
                <tab.icon className="h-5 w-5 shrink-0" />
                <span data-label={tab.label}>{tab.label}</span>
              </NavLink>
              {i === 0 && <span className="mx-1 h-5 w-px shrink-0 bg-[var(--hair)]" />}
            </span>
          ))}
        </nav>
        <SearchPill />
        <HealthGlyph health={health} loading={loading} />
        {settings}
      </header>

      {/* A phone: the dock at the bottom, 12 px in so 8 px-inset content lands on the 20 px gutter, 16 px round. */}
      <div className="chrome fixed inset-x-3 bottom-[max(6px,env(safe-area-inset-bottom))] z-30 overflow-hidden rounded-[16px] md:hidden">
        {/* The status rides on every page, so the dock keeps one shape. */}
        <HealthRow health={health} loading={loading} />
        <hr className="mx-0 border-0 border-t border-[var(--line)]" />
        <nav className="flex h-[50px] items-center px-1.5" aria-label={t('nav.browse')}>
          {([tabs[0], { to: '/search', icon: SearchIcon, label: t('nav.search') }, ...tabs.slice(1)] as Tab[]).map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              aria-label={tab.label}
              className={({ isActive }) =>
                cx('grid h-full flex-1 place-items-center text-idle-icon transition-colors duration-200', isActive && '!text-accent')
              }
            >
              <tab.icon className="h-[21px] w-[21px]" />
            </NavLink>
          ))}
          <NavLink
            to="/settings"
            aria-label={t('nav.settings')}
            className={({ isActive }) =>
              cx('grid h-full flex-1 place-items-center text-idle-icon transition-colors duration-200', isActive && '!text-accent')
            }
          >
            <Settings2 className="h-[21px] w-[21px]" />
          </NavLink>
        </nav>
      </div>

    </>
  )
}

// The bar's search, as nori's: a capsule on the surface with a hairline edge, in the accent while it has the
// keys, when it widens into the room left of it (the tabs keep their places). What is typed is the search
// page's query; the answer shows on that page, under the bar.
function SearchPill() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const onSearch = location.pathname === '/search'
  const urlQ = onSearch ? params.get('q') ?? '' : ''
  const [q, setQ] = useState(urlQ)
  useEffect(() => setQ(urlQ), [urlQ])

  const change = (value: string) => {
    setQ(value)
    const next = new URLSearchParams(onSearch ? params : undefined)
    if (value) next.set('q', value)
    else next.delete('q')
    const query = next.toString()
    navigate(`/search${query ? `?${query}` : ''}`, { replace: onSearch })
  }

  return (
    <label
      className={cx(
        'top-search group/search mx-1 flex h-9 min-w-[36px] cursor-text items-center gap-[7px] rounded-full border border-[var(--hair)] bg-surface pl-2.5 pr-3 text-quiet focus-within:border-accent',
        q && 'has-query',
      )}
    >
      <SearchIcon className={cx('h-[18px] w-[18px] shrink-0 group-focus-within/search:text-accent', onSearch && 'text-accent')} />
      <input
        type="search"
        value={q}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            if (q) change('')
            else e.currentTarget.blur()
          }
        }}
        placeholder={t('topbar.search')}
        aria-label={t('topbar.search')}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-quiet [&::-webkit-search-cancel-button]:hidden"
      />
      {q && (
        <button type="button" onClick={() => change('')} className="-mr-1.5 grid h-6 w-6 place-items-center rounded-full hover:text-white" aria-label={t('search.clearAriaLabel')}>
          <X className="h-4 w-4" />
        </button>
      )}
    </label>
  )
}
