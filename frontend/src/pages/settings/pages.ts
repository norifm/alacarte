import { AlbumList, CloudDownload, InfoCircle, Palette, User, ViewGrid, Cloud } from 'iconoir-react'
import type { ComponentType } from 'react'

import type { PublicSettings } from '../../api/client'
import { AboutPage } from './About'
import { AccountPage } from './Account'
import { AppearancePage } from './Appearance'
import { AppleMusicPage } from './AppleMusic'
import { DownloadsPage } from './Downloads'
import { IntegrationsPage } from './Integrations'
import { LibrarySettingsPage } from './Library'
import type { Flash } from './rows'

export type PageProps = {
  settings: PublicSettings
  /** Read from the server since this page was opened, not kept from before. */
  fresh: boolean
  update: (patch: Partial<PublicSettings>) => void
  reload: () => void
  flash: Flash
}

type Page = {
  id: string
  icon: ComponentType<{ className?: string }>
  titleKey: string
  /** What is on it, in a few words. */
  lineKey: string
  Page: ComponentType<PageProps>
  /** What the search finds on it, by their keys or as they are. */
  words: string[]
}

/** Listed after the categories, as nori's own, but it opens a page elsewhere. */
export const SUPPORT = { url: 'https://buymeacoffee.com/sosjalapeno', name: 'Buy Me a Coffee' }

// The first one is what /settings shows on a wide window. The links that send someone here to sign in to
// Apple or paste a token count on it.
export const PAGES: Page[] = [
  {
    id: 'account',
    icon: User,
    titleKey: 'settings.cardAccount',
    lineKey: 'settings.lines.account',
    Page: AccountPage,
    words: [
      'settings.appleId', 'settings.signIn', 'settings.signInAgain', 'settings.useAnotherAppleId',
      'settings.removeAppleId', 'settings.twoFactorCode',
      'settings.cardMediaUserToken', 'settings.changeUsername', 'settings.changePassword',
      'settings.signOutOnAllDevices', 'nav.signOut',
    ],
  },
  {
    id: 'downloads',
    icon: CloudDownload,
    titleKey: 'nav.downloads',
    lineKey: 'settings.lines.downloads',
    Page: DownloadsPage,
    words: [
      'settings.quality', 'settings.askQualityBeforeManual', 'settings.coverSize', 'settings.cardLyrics',
      'settings.downloadLyrics', 'settings.lyricsFormat', 'settings.cardOtherVersions',
      'settings.showOtherVersionOptions', 'settings.versionsToOffer', 'settings.cardAutoDownloads',
      'settings.enableAutoDownloads', 'settings.checkFrequency', 'settings.qualityFlac', 'settings.qualityAlac',
      'settings.qualityAtmos', 'settings.qualityAac', 'settings.lyricsFormatLrc', 'settings.lyricsFormatTtml',
    ],
  },
  {
    id: 'library',
    icon: AlbumList,
    titleKey: 'settings.library',
    lineKey: 'settings.lines.library',
    Page: LibrarySettingsPage,
    words: [
      'settings.cardFiles', 'settings.namingConvention', 'settings.qobuzCompatible', 'settings.pathTemplate',
      'settings.primaryAlbumArtist', 'settings.stagingInsideLibrary', 'settings.moveLibraryConfirm',
      'settings.cardNames', 'settings.namingLanguageMode', 'settings.acceptedLanguages',
      'settings.cardLibraryMaintenance', 'settings.backfillLibraryTags', 'settings.backfillLyrics',
      'settings.backfillArtists',
    ],
  },
  {
    id: 'appearance',
    icon: Palette,
    titleKey: 'settings.appearance',
    lineKey: 'settings.lines.appearance',
    Page: AppearancePage,
    words: [
      'settings.season', 'settings.seasonFollow', 'settings.theme', 'settings.appearances.day',
      'settings.appearances.night', 'settings.appearances.midnight', 'settings.language',
    ],
  },
  {
    id: 'apple-music',
    icon: Cloud,
    titleKey: 'nav.appleMusic',
    lineKey: 'settings.lines.appleMusic',
    Page: AppleMusicPage,
    words: [
      'settings.cardCatalog', 'settings.storefront', 'settings.autoStorefront', 'settings.contentRating',
      'settings.preferExplicit', 'settings.preferClean', 'settings.cardAppleApi', 'settings.appleLimitLabel',
      'settings.appleIntervalLabel', 'settings.appleMinIntervalLabel', 'settings.appleCooldownLabel',
      'settings.appleAdaptiveLabel', 'settings.appleLimitIntegrationLabel',
    ],
  },
  {
    id: 'integrations',
    icon: ViewGrid,
    titleKey: 'settings.cardIntegrations',
    lineKey: 'settings.lines.integrations',
    Page: IntegrationsPage,
    words: [
      'Navidrome', 'settings.enableNavidromeScan', 'settings.navidromeUrl', 'octo-fiesta',
      'settings.letOctoFiestaUseAlacarte', 'settings.copyToken', 'settings.regenerateToken', 'Subsonic',
    ],
  },
  {
    id: 'about',
    icon: InfoCircle,
    titleKey: 'settings.about',
    lineKey: 'settings.lines.about',
    Page: AboutPage,
    words: ['settings.builtBy', 'settings.sourceCode', 'GitHub'],
  },
]
