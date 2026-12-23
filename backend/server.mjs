import express from 'express'
import cookieParser from 'cookie-parser'
import helmet from 'helmet'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

import { healthRouter } from './routes/health.mjs'
import { settingsRouter } from './routes/settings.mjs'
import { searchRouter } from './routes/search.mjs'
import { albumRouter } from './routes/album.mjs'
import { artistRouter } from './routes/artist.mjs'
import { curatorRouter, labelRouter } from './routes/browse.mjs'
import { downloadRouter } from './routes/download.mjs'
import { queueRouter } from './routes/queue.mjs'
import { eventsRouter } from './routes/events.mjs'
import { libraryRouter } from './routes/library.mjs'
import { authRouter } from './routes/auth.mjs'
import { playlistRouter } from './routes/playlist.mjs'
import { followingRouter } from './routes/following.mjs'
import { cloudLibraryRouter } from './routes/cloudLibrary.mjs'
import { playlistFollowingRouter } from './routes/playlistFollowing.mjs'
import { importsRouter } from './routes/imports.mjs'
import { ensureConfigDir } from './lib/settingsStore.mjs'
import { loadSecretsAtBoot } from './lib/secretKey.mjs'
import { originGuard } from './lib/originGuard.mjs'
import { errorHandler } from './lib/errorHandler.mjs'
import { compressionMiddleware } from './lib/compression.mjs'
import { integrationRouter } from './routes/integration.mjs'
import { isPasswordSet } from './lib/authStore.mjs'
import { generateSetupToken } from './lib/setupToken.mjs'
import { isAuthDisabled, requireAuth } from './lib/requireAuth.mjs'
import { runInLane } from './lib/appleGateway.mjs'
import { applyAppleGatewaySettings } from './lib/appleGatewaySettings.mjs'
import { detectAndApplyStorefront } from './lib/storefrontAuto.mjs'
import { startAutoDownloadScheduler } from './lib/autoDownloads.mjs'
import { startPlaylistSyncScheduler } from './lib/playlistSync.mjs'
import { startPlaylistBackfill } from './lib/playlistBackfill.mjs'
import { initQueue } from './lib/queue.mjs'
import { initLibraryMove } from './lib/libraryMove.mjs'

const PORT = Number(process.env.PORT || 7373)
const CONFIG_DIR = process.env.AMDL_CONFIG_DIR || '/config'
const MUSIC_PATH = process.env.AMDL_MUSIC_PATH || '/music'

await ensureConfigDir(CONFIG_DIR)
loadSecretsAtBoot(CONFIG_DIR)
await initQueue().catch((err) => {
  console.error('queue init failed:', err.message)
})
// Resumes a library move a restart interrupted; it holds the queue itself.
await initLibraryMove().catch((err) => {
  console.error('library move resume failed:', err.message)
})

if (!isAuthDisabled() && !(await isPasswordSet())) {
  generateSetupToken()
}

const app = express()
app.disable('x-powered-by')
app.set('trust proxy', process.env.TRUST_PROXY || 'loopback')
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'https://*.mzstatic.com', 'data:'],
        connectSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        fontSrc: ["'self'", 'https:', 'data:'],
        objectSrc: ["'none'"],
        scriptSrcAttr: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    hsts: {
      maxAge: 15552000,
      includeSubDomains: true,
    },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
  }),
)
// File imports upload full csv column bodies; the global 64kb json limit
// would cut those off. json() skips an already-parsed body, so the larger
// limit applies only to these routes.
app.use('/api/imports', express.json({ limit: '2mb' }))
// One id per album folder, thousands in a large library.
app.use('/api/library/upgrades', express.json({ limit: '2mb' }))
// A whole discography, with what the queue shows of each album.
app.use('/api/download/bulk', express.json({ limit: '2mb' }))
app.use(express.json({ limit: '64kb' }))
app.use(cookieParser())
app.use(compressionMiddleware())
app.use(originGuard())

if (isAuthDisabled()) {
  console.warn(
    '[auth] AUTH_DISABLED=true — built-in password gate is OFF. ' +
      'Only safe when fronted by your own auth (reverse proxy, VPN, mesh network).',
  )
}

app.use((req, _res, next) => {
  const stamp = new Date().toISOString()
  if (!req.path.startsWith('/api/events')) {
    console.log(`[${stamp}] ${req.method} ${req.path}`)
  }
  next()
})

// Every Apple call made while handling a request goes through the Apple gateway in the
// lane of that request: octo-fiesta lookups skip pacing unless the setting says otherwise (a search fires per keystroke),
// everything else is a person waiting on the UI. (Schedulers, backfills and download jobs set their own lane.)
app.use('/api', (req, _res, next) => {
  runInLane(/^\/integration\b/.test(req.path) ? 'integration' : 'interactive', next)
})

// Auth router is mounted before the guard so /state, /setup, and /login
// remain reachable for bootstrap. The guard then protects everything else.
app.use('/api/auth', authRouter)
app.use(requireAuth())

app.use('/api/health', healthRouter)
app.use('/api/settings', settingsRouter)
app.use('/api/search', searchRouter)
app.use('/api/album', albumRouter)
app.use('/api/artist', artistRouter)
app.use('/api/curator', curatorRouter)
app.use('/api/label', labelRouter)
app.use('/api/download', downloadRouter)
app.use('/api/queue', queueRouter)
app.use('/api/events', eventsRouter)
app.use('/api/library', libraryRouter)
app.use('/api/playlist', playlistRouter)
app.use('/api/following', followingRouter)
app.use('/api/playlist-following', playlistFollowingRouter)
app.use('/api/imports', importsRouter)
app.use('/api/cloud-library', cloudLibraryRouter)
app.use('/api/integration/v1', integrationRouter)

applyAppleGatewaySettings({ resetPace: false }).catch(() => {})
// Keep the catalog storefront aligned with the Apple ID's real region; a stale
// "us" default makes region-locked albums fail with "error getting album
// response". Needs a media-user-token, so it silently no-ops without one.
detectAndApplyStorefront().catch(() => {})
startAutoDownloadScheduler()
startPlaylistSyncScheduler()
startPlaylistBackfill()

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const publicDir = path.join(__dirname, 'public')
if (fs.existsSync(publicDir)) {
  const assetsDir = path.join(publicDir, 'assets')
  const fontsDir = path.join(publicDir, 'fonts')
  app.use(
    express.static(publicDir, {
      index: false,
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.startsWith(`${assetsDir}${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        } else if (filePath.startsWith(`${fontsDir}${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=604800')
        }
      },
    }),
  )
  // Files of an older build are gone, not a page of the app.
  app.use('/assets', (_req, res) => res.status(404).end())
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache')
    res.sendFile(path.join(publicDir, 'index.html'))
  })
} else {
  app.get('/', (_req, res) => {
    res
      .status(200)
      .type('text/plain')
      .send('alacarte backend running (frontend not bundled)')
  })
}

app.use(errorHandler())

app.listen(PORT, '0.0.0.0', () => {
  console.log(
    `alacarte listening on :${PORT} (music=${MUSIC_PATH} config=${CONFIG_DIR})`,
  )
})
