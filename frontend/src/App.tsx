import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { AnimatePresence } from 'framer-motion'
import { useTranslation } from 'react-i18next'

import { HomePage } from './pages/Home'
import { BackButton, TopBar } from './components/TopBar'
import { PageWrapper } from './components/PageWrapper'
import { AuthScreen } from './components/AuthScreen'
import { useHealth } from './hooks/useHealth'
import { useAppSettings } from './hooks/useAppSettings'
import { LibraryPresenceProvider } from './hooks/useLibraryPresence'
import { QueueProvider } from './hooks/useQueue'
import { applyUiLanguage } from './i18n'
import { routeLoaders } from './lib/prefetch'
import { startHints } from './lib/hints'
import { setLook } from './lib/seasons'
import { cx } from './lib/cx'
import { Dots } from './components/Dots'
import { Sketch } from './components/Sketch'
import { api, type AuthState, setUnauthorizedHandler } from './api/client'

const RELOADED_KEY = 'alacarte.chunkReload'

// After an update the page files an open tab knows about are gone. Reloading
// gets the new ones; the address already points at the page being opened.
function lazyPage(load: () => Promise<ComponentType>) {
  return lazy(async () => {
    try {
      return { default: await load() }
    } catch (err) {
      const last = Number(sessionStorage.getItem(RELOADED_KEY) || 0)
      if (Date.now() - last < 60_000) throw err
      sessionStorage.setItem(RELOADED_KEY, String(Date.now()))
      window.location.reload()
      return new Promise<never>(() => {})
    }
  })
}

const QueuePage = lazyPage(() => routeLoaders.queue().then((m) => m.QueuePage))
const SearchPage = lazyPage(() => routeLoaders.search().then((m) => m.SearchPage))
const LibraryPage = lazyPage(() => routeLoaders.library().then((m) => m.LibraryPage))
const AlbumPage = lazyPage(() => routeLoaders.album().then((m) => m.AlbumPage))
const ArtistPage = lazyPage(() => routeLoaders.artist().then((m) => m.ArtistPage))
const PlaylistPage = lazyPage(() => routeLoaders.playlist().then((m) => m.PlaylistPage))
const CuratorPage = lazyPage(() => routeLoaders.browse().then((m) => m.CuratorPage))
const LabelPage = lazyPage(() => routeLoaders.browse().then((m) => m.LabelPage))
const StatusPage = lazyPage(() => routeLoaders.status().then((m) => m.StatusPage))
const SettingsPage = lazyPage(() => routeLoaders.settings().then((m) => m.SettingsPage))
const FollowingPage = lazyPage(() => routeLoaders.following().then((m) => m.FollowingPage))
const ImportsPage = lazyPage(() => routeLoaders.imports().then((m) => m.ImportsPage))
const CloudLibraryPage = lazyPage(() => routeLoaders.cloudLibrary().then((m) => m.CloudLibraryPage))

// Start checking auth state immediately at module load so it overlaps with React boot.
let initialAuthPromise: Promise<AuthState> | null = api.authState()
// App awaits this and shows the error; until it mounts nobody else does.
initialAuthPromise.catch(() => {})

startHints()

type AuthLimits = {
  minPasswordLength: number
  usernameMinLength: number
  usernameMaxLength: number
}

type AuthGate =
  | { status: 'loading' }
  | ({ status: 'setup'; requiresSetupToken: boolean } & AuthLimits)
  | ({ status: 'login' } & AuthLimits)
  | { status: 'authed' }

const DEFAULT_LIMITS: AuthLimits = {
  minPasswordLength: 12,
  usernameMinLength: 2,
  usernameMaxLength: 32,
}

function limitsFromState(state: AuthState): AuthLimits {
  return {
    minPasswordLength: state.minPasswordLength ?? DEFAULT_LIMITS.minPasswordLength,
    usernameMinLength: state.usernameMinLength ?? DEFAULT_LIMITS.usernameMinLength,
    usernameMaxLength: state.usernameMaxLength ?? DEFAULT_LIMITS.usernameMaxLength,
  }
}

export default function App() {
  const { t } = useTranslation()
  const [gate, setGate] = useState<AuthGate>({ status: 'loading' })
  const [bootError, setBootError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setBootError(null)
      const pending = initialAuthPromise
      initialAuthPromise = null
      const state: AuthState = await (pending || api.authState())
      if (state.authDisabled || state.authed) {
        setGate({ status: 'authed' })
        return
      }
      if (!state.passwordSet) {
        setGate({
          status: 'setup',
          requiresSetupToken: Boolean(state.requiresSetupToken),
          ...limitsFromState(state),
        })
        return
      }
      // Password is set but the session cookie isn't valid — show login
      // before any authed UI gets a chance to render.
      setGate({ status: 'login', ...limitsFromState(state) })
    } catch (err) {
      setBootError(err instanceof Error ? err.message : t('app.unableToReachAuth'))
      setGate({ status: 'loading' })
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  useEffect(() => {
    setUnauthorizedHandler(({ needsSetup }) => {
      setGate((prev) =>
        prev.status === 'setup' || prev.status === 'login'
          ? prev
          : needsSetup
            ? { status: 'setup', requiresSetupToken: false, ...DEFAULT_LIMITS }
            : { status: 'login', ...DEFAULT_LIMITS },
      )
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  if (gate.status === 'loading') {
    return (
      <div className="fixed inset-0 flex items-center justify-center px-4">
        {bootError ? (
          <div className="w-full max-w-md p-5 text-center space-y-3">
            <p className="text-sm font-semibold text-rose-500">{t('app.couldNotLoadAuthState')}</p>
            <p className="text-xs text-quiet break-words">{bootError}</p>
            <button type="button" onClick={refresh} className="pill small quiet">
              {t('app.retry')}
            </button>
          </div>
        ) : (
          <Dots />
        )}
      </div>
    )
  }
  if (gate.status === 'setup' || gate.status === 'login') {
    return (
      <AnimatePresence mode="wait">
        <AuthScreen
          mode={gate.status}
          minPasswordLength={gate.minPasswordLength}
          usernameMinLength={gate.usernameMinLength}
          usernameMaxLength={gate.usernameMaxLength}
          requiresSetupToken={gate.status === 'setup' ? gate.requiresSetupToken : false}
          onAuthenticated={() => setGate({ status: 'authed' })}
        />
      </AnimatePresence>
    )
  }

  return (
    <LibraryPresenceProvider>
      <QueueProvider>
        <AuthedApp />
      </QueueProvider>
    </LibraryPresenceProvider>
  )
}

// While a page's own file loads: a title and a list, standing where they will.
function RouteFallback({ wide }: { wide: boolean }) {
  return (
    <div className={cx('sketch', wide && 'list-page')}>
      <div className={cx('page-head', wide && 'with-tabs')}>
        <span className="line h-10 w-48 text-[31px] md:h-[52px]">
          <i className="p w-full" />
        </span>
      </div>
      <div className={wide ? 'mt-[86px] md:mt-[87px]' : 'mt-5'}>
        <Sketch kind={wide ? 'grid' : 'rows'} />
      </div>
    </div>
  )
}

function AuthedApp() {
  const { health, loading } = useHealth()
  const location = useLocation()
  const settings = useAppSettings()

  // The UI-language setting lives in backend settings (so it follows the
  // user across browsers/devices), not just localStorage — apply it to
  // i18next whenever settings load or change. 'system' means "follow the
  // browser's language", which i18next-browser-languagedetector handles.
  useEffect(() => {
    if (settings) applyUiLanguage(settings.uiLanguage)
  }, [settings?.uiLanguage])

  // The season and appearance follow the user across browsers like the language does.
  useEffect(() => {
    if (settings) setLook({ season: settings.season, appearance: settings.appearance })
  }, [settings?.season, settings?.appearance])

  const detail = DETAIL.test(location.pathname)
  const wide = WIDE.test(location.pathname)

  // The bar is centred over the page's column, which a classic scrollbar narrows: half its width. Known
  // before the first paint, so the bar never moves.
  useLayoutEffect(() => {
    const main = mainRef.current
    if (!main) return
    const measure = () =>
      document.documentElement.style.setProperty('--scrollbar', `${main.offsetWidth - main.clientWidth}px`)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  // Each page opens at its top.
  const mainRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    mainRef.current?.scrollTo(0, 0)
  }, [location.pathname])

  return (
    <>
      <TopBar health={health} loading={loading} />

      {/* The page scrolls inside here, under the chrome, as nori's does: the document itself never scrolls,
          so a phone's toolbars stay put and the dock never moves. */}
      <main ref={mainRef} id="main" className="fixed inset-0 isolate overflow-y-auto overscroll-contain">
        <div className={cx('page', wide && 'wide')}>
          {detail && <BackButton mobile />}
          <Suspense fallback={<RouteFallback wide={wide} />}>
            {/* Keyed so that going from one album or artist to the next starts a new page; without it the last
                one's errors, banners and follow state stay on screen. Settings is one page, so what is being
                typed stays when the category changes. */}
            <Routes location={location} key={location.pathname.replace(/^\/settings\/.*/, '/settings')}>
              <Route path="/" element={<PageWrapper><HomePage /></PageWrapper>} />
              <Route path="/queue" element={<PageWrapper><QueuePage /></PageWrapper>} />
              <Route path="/search" element={<PageWrapper><SearchPage /></PageWrapper>} />
              <Route path="/library" element={<PageWrapper><LibraryPage /></PageWrapper>} />
              <Route path="/following" element={<PageWrapper><FollowingPage /></PageWrapper>} />
              <Route path="/imports" element={<PageWrapper><ImportsPage /></PageWrapper>} />
              <Route path="/cloud-library" element={<PageWrapper><CloudLibraryPage /></PageWrapper>} />
              <Route path="/album/:id" element={<PageWrapper><AlbumPage /></PageWrapper>} />
              <Route path="/artist/:id" element={<PageWrapper><ArtistPage /></PageWrapper>} />
              <Route path="/curator/:id" element={<PageWrapper><CuratorPage /></PageWrapper>} />
              <Route path="/label/:id" element={<PageWrapper><LabelPage /></PageWrapper>} />
              <Route path="/playlist/library/:libraryId" element={<PageWrapper><PlaylistPage /></PageWrapper>} />
              <Route path="/playlist/:id" element={<PageWrapper><PlaylistPage /></PageWrapper>} />
              <Route path="/status" element={<PageWrapper><StatusPage /></PageWrapper>} />
              <Route path="/settings/:category?" element={<PageWrapper><SettingsPage /></PageWrapper>} />
            </Routes>
          </Suspense>
        </div>
      </main>
    </>
  )
}

/** Pages reached from another one, which offer a way back; the sections in the chrome do not. */
const DETAIL = /^\/((album|artist|playlist|curator|label)\/|queue\/?$)/

/** Lists of covers and rows, which take the whole window; the rest stand in the top bar's column. */
const WIDE = /^\/(queue|search|library|cloud-library|imports|following)?\/?$/
