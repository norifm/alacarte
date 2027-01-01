import express from 'express'

import {
  VERSION_GROUP_VALUES,
  readPublicSettings,
  writeSettings,
  encryptSecret,
  readSettings,
  AUTO_DOWNLOAD_FREQUENCY_VALUES,
  NAMING_CONVENTION_VALUES,
  decryptSecret,
  APPLE_GATEWAY_LIMITS,
  clampSetting,
  SEASON_VALUES,
  APPEARANCE_VALUES,
} from '../lib/settingsStore.mjs'
import {
  UI_LANGUAGE_VALUES,
  ACCEPTED_LANGUAGE_VALUES,
  NAMING_LANGUAGE_MODE_VALUES,
  MAX_ACCEPTED_LANGUAGES,
} from '../lib/metadataLanguage.mjs'
import {
  startWrapperLogin,
  submit2FA,
  cancelLogin,
  getLoginStatus,
  isWrapperReachable,
  clearHardBlock,
  getHardBlock,
} from '../lib/wrapperLogin.mjs'
import { generateIntegrationToken } from '../lib/apiToken.mjs'
import { appleGateway, runInLane } from '../lib/appleGateway.mjs'
import { applyAppleGatewaySettings } from '../lib/appleGatewaySettings.mjs'
import { dropCloudLists } from '../lib/cloudLists.mjs'
import { storefrontList } from '../lib/storefrontList.mjs'
import { detectAndApplyStorefront } from '../lib/storefrontAuto.mjs'
import {
  startTagBackfill,
  getTagBackfillStatus,
  stopTagBackfill,
} from '../lib/tagBackfill.mjs'
import {
  startLyricsBackfill,
  getLyricsBackfillStatus,
  stopLyricsBackfill,
} from '../lib/lyricsBackfill.mjs'
import {
  startArtistBackfill,
  getArtistBackfillStatus,
  stopArtistBackfill,
} from '../lib/artistCredits.mjs'
import { parsePathTemplate, pathTemplateErrorMessage } from '../lib/pathTemplate.mjs'
import {
  getLibraryMoveStatus,
  isLibraryMoveRunning,
  previewLibraryMove,
  startLibraryMove,
  stopLibraryMove,
  undoLibraryMove,
} from '../lib/libraryMove.mjs'

export const settingsRouter = express.Router()

export const WRITABLE_KEYS = new Set([
  'storefront',
  'autoStorefront',
  'language',
  'quality',
  'convertToFlac',
  'coverSize',
  'downloadLyrics',
  'promptForDownloadQuality',
  'explicitFilter',
  'lyricsFormat',
  'navidromeEnabled',
  'navidromeUrl',
  'navidromeUser',
  'navidromePassword',
  'octoIntegrationEnabled',
  'autoDownloadsEnabled',
  'autoDownloadCheckFrequency',
  'stagingInsideMusicLibrary',
  'namingConvention',
  'pathTemplate',
  'primaryAlbumArtist',
  'versionOptionsEnabled',
  'versionOptions',
  'uiLanguage',
  'season',
  'appearance',
  'acceptedLanguages',
  'namingLanguageMode',
  'appleGatewayIntervalMs',
  'appleGatewayMinIntervalMs',
  'appleGatewayEnabled',
  'appleGatewayPaceIntegration',
  'appleGatewayAdaptive',
  'appleGatewayCooldownMinutes',
  ])

const APPLE_GATEWAY_FLAGS = new Set(['appleGatewayEnabled', 'appleGatewayPaceIntegration', 'appleGatewayAdaptive'])
const EXPLICIT_FILTER_VALUES = new Set(['explicit', 'clean', 'both'])
const LYRICS_FORMAT_VALUES = new Set(['lrc', 'ttml', 'both'])
const QUALITY_VALUES = new Set(['flac', 'alac', 'atmos', 'aac'])

settingsRouter.get('/', async (_req, res) => {
  try {
    const base = await readPublicSettings()
    res.json({ ...base, hardBlockReason: getHardBlock() || null })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

settingsRouter.get('/storefronts', async (req, res) => {
  try {
    res.json({ storefronts: await storefrontList(req.query.lang) })
  } catch (err) {
    res.status(502).json({ error: err.message })
  }
})

settingsRouter.put('/', async (req, res) => {
  try {
    const body = req.body || {}
    if (Object.prototype.hasOwnProperty.call(body, 'pathTemplate')) {
      const parsed = parsePathTemplate(body.pathTemplate)
      if (parsed.error) {
        res.status(400).json({ error: pathTemplateErrorMessage(parsed.error), code: `pathTemplate.${parsed.error}` })
        return
      }
    }
    const patch = {}
    for (const [k, v] of Object.entries(body)) {
      if (!WRITABLE_KEYS.has(k)) continue
      if (k === 'explicitFilter' && !EXPLICIT_FILTER_VALUES.has(v)) continue
      if (k === 'lyricsFormat' && !LYRICS_FORMAT_VALUES.has(v)) continue
      if (k === 'quality' && !QUALITY_VALUES.has(v)) continue
      if (k === 'namingConvention' && !NAMING_CONVENTION_VALUES.has(v)) continue
      if (k === 'pathTemplate') {
        patch[k] = parsePathTemplate(v).stored
        continue
      }
      if (k === 'primaryAlbumArtist' && typeof v !== 'boolean') continue
      if (APPLE_GATEWAY_FLAGS.has(k) && typeof v !== 'boolean') continue
      if (k === 'autoStorefront' && typeof v !== 'boolean') continue
      if (k in APPLE_GATEWAY_LIMITS) {
        patch[k] = clampSetting(v, ...APPLE_GATEWAY_LIMITS[k])
        continue
      }
      if (k === 'versionOptionsEnabled' && typeof v !== 'boolean') continue
      if (k === 'octoIntegrationEnabled' && typeof v !== 'boolean') continue
      if (k === 'versionOptions' && !Array.isArray(v)) continue
      if (k === 'autoDownloadCheckFrequency' && !AUTO_DOWNLOAD_FREQUENCY_VALUES.has(v)) continue
      if (k === 'uiLanguage' && !UI_LANGUAGE_VALUES.has(v)) continue
      if (k === 'season' && !SEASON_VALUES.has(v)) continue
      if (k === 'appearance' && !APPEARANCE_VALUES.has(v)) continue
      if (k === 'namingLanguageMode' && !NAMING_LANGUAGE_MODE_VALUES.has(v)) continue
      if (k === 'acceptedLanguages') {
        if (!Array.isArray(v)) continue
        const seen = new Set()
        patch[k] = v
          .map((x) => String(x || '').trim().toLowerCase())
          .filter((code) => {
            if (!ACCEPTED_LANGUAGE_VALUES.has(code) || seen.has(code)) return false
            seen.add(code)
            return true
          })
          .slice(0, MAX_ACCEPTED_LANGUAGES)
        continue
      }
      if (k === 'navidromePassword') {
        if (v) {
          patch[k] = encryptSecret(v)
        } else {
          patch[k] = null
        }
        continue
      }
      patch[k] = v
    }
    // Picking a storefront by hand means "stop second-guessing me": detection
    // only runs again if the toggle is explicitly turned back on.
    if (patch.storefront !== undefined && patch.autoStorefront === undefined) {
      const current = await readSettings()
      if (patch.storefront !== current.storefront) patch.autoStorefront = false
    }
    const saved = await writeSettings(patch)
    if (patch.autoStorefront === true) await detectAndApplyStorefront()
    if (Object.keys(patch).some((k) => k.startsWith('appleGateway'))) await applyAppleGatewaySettings()
    if (saved.octoIntegrationEnabled && !saved.octoIntegrationToken) {
      await writeSettings({ octoIntegrationToken: encryptSecret(generateIntegrationToken()) })
    }
    res.json(await readPublicSettings())
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Token the octo-fiesta Apple Music provider uses (AppleMusic__ApiToken).
settingsRouter.get('/octo-integration/token', async (_req, res) => {
  try {
    const s = await readSettings()
    res.json({ token: s.octoIntegrationToken ? decryptSecret(s.octoIntegrationToken) : null })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

settingsRouter.post('/octo-integration/token', async (_req, res) => {
  try {
    const token = generateIntegrationToken()
    await writeSettings({ octoIntegrationToken: encryptSecret(token) })
    res.json({ token })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

settingsRouter.post('/apple-credentials', async (req, res) => {
  try {
    const { email, password, autoLogin = true } = req.body || {}
    if (!email || !password) {
      return res.status(400).json({ error: 'email and password required' })
    }
    await writeSettings({
      appleEmail: encryptSecret(email),
      applePassword: encryptSecret(password),
    })
    clearHardBlock()

    if (!autoLogin) {
      return res.json({ ok: true, loginStarted: false })
    }

    const wrapperOk = await isWrapperReachable()
    if (!wrapperOk) {
      return res.json({
        ok: true,
        loginStarted: false,
        loginError:
          'Wrapper supervisor not reachable — check that the wrapper container is running.',
      })
    }

    startWrapperLogin({ email, password }).catch(() => {})
    return res.json({ ok: true, loginStarted: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

settingsRouter.get('/apple-credentials/login-status', (_req, res) => {
  res.json(getLoginStatus())
})

settingsRouter.post('/apple-credentials/login', async (_req, res) => {
  try {
    const wrapperOk = await isWrapperReachable()
    if (!wrapperOk) {
      return res.status(503).json({
        error:
          'Wrapper supervisor not reachable — check that the wrapper container is running.',
      })
    }
    const s = await readSettings()
    const email = decryptSecret(s.appleEmail)
    const password = decryptSecret(s.applePassword)
    if (!email || !password) {
      return res.status(400).json({ error: 'no credentials stored' })
    }
    startWrapperLogin({ email, password }).catch(() => {})
    res.json({ ok: true, loginStarted: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

settingsRouter.post('/apple-credentials/2fa', async (req, res) => {
  try {
    const { code } = req.body || {}
    if (!code) return res.status(400).json({ error: 'code required' })
    const r = await submit2FA(code)
    res.json(r)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

settingsRouter.post('/apple-credentials/cancel-login', async (_req, res) => {
  try {
    const r = await cancelLogin()
    res.json(r)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

settingsRouter.delete('/apple-credentials', async (_req, res) => {
  try {
    await writeSettings({ appleEmail: null, applePassword: null })
    clearHardBlock()
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

settingsRouter.post('/media-user-token', async (req, res) => {
  try {
    const { token } = req.body || {}
    if (!token) return res.status(400).json({ error: 'token required' })
    await writeSettings({
      mediaUserToken: encryptSecret(token),
      downloadLyrics: true,
    })
    dropCloudLists()
    // The token is what unlocks /v1/me/storefront, so sync the storefront with
    // the account right away instead of making the user pick it manually.
    const detected = await detectAndApplyStorefront()
    res.json({
      ok: true,
      storefront: detected.ok ? detected.storefront : null,
      storefrontChanged: Boolean(detected.ok && detected.changed),
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

settingsRouter.delete('/media-user-token', async (_req, res) => {
  try {
    await writeSettings({ mediaUserToken: null, downloadLyrics: false })
    dropCloudLists()
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// State of the shared Apple request limiter (see lib/appleGateway.mjs).
settingsRouter.get('/apple-status', (_req, res) => {
  res.json(appleGateway.status())
})

// Forgets the pace limit learned from past 429s and the strike count.
settingsRouter.post('/apple-status/reset', (_req, res) => {
  appleGateway.resetLearned()
  res.json(appleGateway.status())
})

// Backfills walk and rewrite library files, so they never run while a
// library move renames them (and the move waits for none to be running).
function backfillRunning() {
  return getTagBackfillStatus().running || getLyricsBackfillStatus().running || getArtistBackfillStatus().running
}

function refuseDuringMove(res) {
  if (!isLibraryMoveRunning()) return false
  res.status(409).json({ error: 'a library move is running', code: 'libraryMove.running' })
  return true
}

settingsRouter.get('/tag-backfill', (_req, res) => {
  res.json(getTagBackfillStatus())
})

settingsRouter.post('/tag-backfill', async (req, res) => {
  if (refuseDuringMove(res)) return
  try {
    res.json(
      await runInLane('background', () =>
        startTagBackfill({
          dryRun: Boolean(req.body?.dryRun),
          retryUnmatched: Boolean(req.body?.retryUnmatched),
        }),
      ),
    )
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message })
  }
})

settingsRouter.post('/tag-backfill/stop', (_req, res) => {
  res.json(stopTagBackfill())
})

settingsRouter.get('/lyrics-backfill', (_req, res) => {
  res.json(getLyricsBackfillStatus())
})

settingsRouter.post('/lyrics-backfill', async (_req, res) => {
  if (refuseDuringMove(res)) return
  try {
    res.json(await runInLane('background', () => startLyricsBackfill()))
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message })
  }
})

settingsRouter.post('/lyrics-backfill/stop', (_req, res) => {
  res.json(stopLyricsBackfill())
})

settingsRouter.get('/artist-backfill', (_req, res) => {
  res.json(getArtistBackfillStatus())
})

settingsRouter.post('/artist-backfill', async (_req, res) => {
  if (refuseDuringMove(res)) return
  try {
    res.json(await runInLane('background', () => startArtistBackfill()))
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message })
  }
})

settingsRouter.post('/artist-backfill/stop', (_req, res) => {
  res.json(stopArtistBackfill())
})

// Moving the library to a new folder scheme or primary-artist setting.
// The dialog asks for a dry run first; starting saves the setting.
settingsRouter.get('/library-move', (_req, res) => {
  res.json(getLibraryMoveStatus())
})

settingsRouter.post('/library-move/preview', async (req, res) => {
  try {
    const result = await previewLibraryMove({
      pathTemplate: req.body?.pathTemplate ?? '',
      primaryAlbumArtist: Boolean(req.body?.primaryAlbumArtist),
    })
    if (result.error) {
      const code = result.error
      res.status(400).json({ error: pathTemplateErrorMessage(code.replace(/^pathTemplate\./, '')), code })
      return
    }
    res.json(result)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

settingsRouter.post('/library-move', async (req, res) => {
  try {
    res.json(
      await startLibraryMove({
        pathTemplate: req.body?.pathTemplate ?? '',
        primaryAlbumArtist: Boolean(req.body?.primaryAlbumArtist),
        isBusy: backfillRunning,
      }),
    )
  } catch (err) {
    const code = err.code || null
    const message = code?.startsWith('pathTemplate.') ? pathTemplateErrorMessage(code.slice(13)) : err.message
    res.status(err.statusCode || 500).json({ error: message, code })
  }
})

settingsRouter.post('/library-move/stop', (_req, res) => {
  res.json(stopLibraryMove())
})

settingsRouter.post('/library-move/undo', async (_req, res) => {
  try {
    res.json(await undoLibraryMove())
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message, code: err.code || null })
  }
})
