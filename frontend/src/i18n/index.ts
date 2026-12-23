import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'

import en from './locales/en.json'

// Small, curated set of UI languages — must match backend/lib/metadataLanguage.mjs's
// LANGUAGE_CATALOG. 'zh' is Simplified Chinese (kept as the bare code for
// backward compatibility with existing installs/locale files) and 'zh-hant'
// is Traditional Chinese — see metadataLanguage.mjs's LANGUAGE_CATALOG
// comment and README's "Language support" section for why 'zh' wasn't
// renamed to 'zh-Hans'.
export const SUPPORTED_LANGUAGES = ['en', 'zh', 'zh-hant', 'ja', 'ko', 'es', 'fr'] as const
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]

export const LANGUAGE_NATIVE_LABELS: Record<SupportedLanguage, string> = {
  en: 'English',
  zh: '简体中文',
  'zh-hant': '繁體中文',
  ja: '日本語',
  ko: '한국어',
  es: 'Español',
  fr: 'Français',
}

// Non-English locales are split into separate chunks and loaded only when
// active, keeping ~260 KB of unused translation JSON out of the main bundle.
// Note: 'zh-Hant' keeps i18next's title-cased script subtag so lookup hits
// Traditional Chinese instead of falling through to Simplified ('zh').
const LOCALE_LOADERS: Record<string, () => Promise<{ default: Record<string, unknown> }>> = {
  zh: () => import('./locales/zh.json'),
  'zh-Hant': () => import('./locales/zh-hant.json'),
  ja: () => import('./locales/ja.json'),
  ko: () => import('./locales/ko.json'),
  es: () => import('./locales/es.json'),
  fr: () => import('./locales/fr.json'),
}

function resourceKeyFor(lng?: string): string {
  const lower = String(lng || '').toLowerCase()
  if (lower === 'zh-hant' || /^zh-(tw|hk|mo)\b/.test(lower) || (lower.startsWith('zh') && lower.includes('hant'))) {
    return 'zh-Hant'
  }
  const base = lower.split('-')[0]
  return base || 'en'
}

const pendingLoads = new Map<string, Promise<void>>()

async function ensureLanguageLoaded(lng?: string): Promise<void> {
  const key = resourceKeyFor(lng)
  if (key === 'en' || i18n.hasResourceBundle(key, 'translation')) return
  const loader = LOCALE_LOADERS[key]
  if (!loader) return
  let pending = pendingLoads.get(key)
  if (!pending) {
    pending = loader()
      .then((mod) => {
        i18n.addResourceBundle(key, 'translation', mod.default, true, true)
      })
      .finally(() => {
        pendingLoads.delete(key)
      })
    pendingLoads.set(key, pending)
  }
  await pending
}

let latestSwitch = 0

// Loads the translations first, then switches. Loading takes a moment, so only
// the last language asked for is applied.
async function switchLanguage(lng?: string): Promise<void> {
  const request = ++latestSwitch
  try {
    await ensureLanguageLoaded(lng ?? detectedLanguage())
  } catch (err) {
    console.error('could not load the translations:', err)
  }
  if (request === latestSwitch) await i18n.changeLanguage(lng)
}

// What changeLanguage(undefined) is going to pick.
function detectedLanguage(): string {
  const { languageDetector, languageUtils } = i18n.services
  return languageUtils.getBestMatchFromCodes([languageDetector?.detect() ?? []].flat())
}

const started = i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
    },
    partialBundledLanguages: true,
    fallbackLng: 'en',
    supportedLngs: SUPPORTED_LANGUAGES as unknown as string[],
    nonExplicitSupportedLngs: true,
    detection: {
      // "Follow system default" reads navigator.language; an explicit
      // uiLanguage setting (applyUiLanguage below) always overrides it and
      // is what gets cached, so a saved choice survives across browsers too
      // (it lives in backend settings, not just localStorage).
      order: ['localStorage', 'navigator'],
      caches: ['localStorage'],
      // Bucket zh-* by script/region before i18next strips regions, or
      // zh-TW and zh-HK browsers would get the Simplified translation.
      convertDetectedLanguage: (lng: string) => {
        const lower = lng.toLowerCase()
        if (!lower.startsWith('zh')) return lng
        return lower.includes('hant') || /^zh-(tw|hk|mo)\b/.test(lower) ? 'zh-hant' : 'zh'
      },
    },
    interpolation: { escapeValue: false },
  })

/** Settles once the first language is loaded, so nothing is drawn in English first. */
export const i18nReady: Promise<void> = started.then(() => {
  if (resourceKeyFor(i18n.language) !== 'en') return switchLanguage(i18n.language)
})

// Keep <html lang> in step with the UI language, for screen readers and
// the browser's own hyphenation and font selection.
const syncHtmlLang = (lng?: string) => {
  document.documentElement.lang = lng || 'en'
}
i18n.on('languageChanged', syncHtmlLang)
syncHtmlLang(i18n.resolvedLanguage)

// The key i18next-browser-languagedetector caches the language under.
const DETECTOR_CACHE_KEY = 'i18nextLng'

/**
 * Apply the user's uiLanguage setting ('system' | one of SUPPORTED_LANGUAGES).
 * The detector reads its cache before the browser's languages, so 'system' has
 * to clear it or it would find the previous explicit pick again.
 */
export function applyUiLanguage(uiLanguage: string | null | undefined) {
  if (!uiLanguage || uiLanguage === 'system') {
    try {
      window.localStorage.removeItem(DETECTOR_CACHE_KEY)
    } catch {}
    void switchLanguage()
    return
  }
  if ((SUPPORTED_LANGUAGES as readonly string[]).includes(uiLanguage)) {
    void switchLanguage(uiLanguage)
  }
}

export default i18n
