import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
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
import { setLook } from './lib/seasons'
import { Dots } from './components/Dots'
import { api, type AuthState, setUnauthorizedHandler } from './api/client'

const SearchPage = lazy(() => routeLoaders.search().then((m) => ({ default: m.SearchPage })))
const LibraryPage = lazy(() => routeLoaders.library().then((m) => ({ default: m.LibraryPage })))
const AlbumPage = lazy(() => routeLoaders.album().then((m) => ({ default: m.AlbumPage })))
const ArtistPage = lazy(() => routeLoaders.artist().then((m) => ({ default: m.ArtistPage })))
const PlaylistPage = lazy(() => routeLoaders.playlist().then((m) => ({ default: m.PlaylistPage })))
const CuratorPage = lazy(() => routeLoaders.browse().then((m) => ({ default: m.CuratorPage })))
const LabelPage = lazy(() => routeLoaders.browse().then((m) => ({ default: m.LabelPage })))
const StatusPage = lazy(() => routeLoaders.status().then((m) => ({ default: m.StatusPage })))
const SettingsPage = lazy(() => routeLoaders.settings().then((m) => ({ default: m.SettingsPage })))
const FollowingPage = lazy(() => routeLoaders.following().then((m) => ({ default: m.FollowingPage })))
const ImportsPage = lazy(() => routeLoaders.imports().then((m) => ({ default: m.ImportsPage })))
const CloudLibraryPage = lazy(() => routeLoaders.cloudLibrary().then((m) => ({ default: m.CloudLibraryPage })))

// Start checking auth state immediately at module load so it overlaps with React boot.
let initialAuthPromise: Promise<AuthState> | null = api.authState().catch(() => {
  initialAuthPromise = null
  return Promise.reject(new Error('auth probe failed'))
})
// Prevent unhandled rejection before App mounts.
initialAuthPromise.catch(() => {})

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

const routeFallback = (
  <div className="flex justify-center py-16">
    <Dots />
  </div>
)

function AuthedApp() {
  const { health, loading } = useHealth()
  const location = useLocation()
  const settings = useAppSettings()

  // The UI-language setting lives in backend settings (so it follows the
  // user across browsers/devices), not just localStorage — apply it to
  // i18next whenever settings load or change. 'system' means "follow the
  // browser's language", which i18next-browser-languagedetector handles.
  useEffect(() => {
    applyUiLanguage(settings?.uiLanguage)
  }, [settings?.uiLanguage])

  // The season and appearance follow the user across browsers like the language does.
  useEffect(() => {
    if (settings) setLook({ season: settings.season, appearance: settings.appearance })
  }, [settings?.season, settings?.appearance])

  const detail = DETAIL.test(location.pathname)

  // The bar is centred over the page's column, which a classic scrollbar narrows: half its width.
  useEffect(() => {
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
          so a phone's toolbars stay put and the dock never moves. The column is the top bar's width. */}
      <main ref={mainRef} id="main" className="fixed inset-0 isolate overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-[calc(var(--column)+2*var(--gutter))] px-[var(--gutter)] pt-[var(--top-h)] pb-[calc(140px+env(safe-area-inset-bottom))] md:pb-12">
          {detail && <BackButton mobile />}
          <Suspense fallback={routeFallback}>
            <Routes location={location}>
              <Route path="/" element={<PageWrapper><HomePage /></PageWrapper>} />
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
              <Route path="/settings" element={<PageWrapper><SettingsPage /></PageWrapper>} />
            </Routes>
          </Suspense>
        </div>
      </main>
    </>
  )
}

/** Pages reached from another one, which offer a way back; the sections in the chrome do not. */
const DETAIL = /^\/(album|artist|playlist|curator|label)\//
