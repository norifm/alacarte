import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import {
  Cloud,
  CloudDownload,
  MusicNote,
  RefreshDouble as Loader2,
  Refresh as RefreshCw,
  Xmark as X,
} from 'iconoir-react'

import {
  api,
  artworkUrl,
  type Album,
  type CloudLibraryAlbum,
  type CloudLibraryHealth,
  type CloudLibraryKind,
  type CloudLibraryPage as CloudPage,
  type CloudLibraryPlaylist,
  type CloudLibraryQuery,
  type CloudLibrarySong,
  type Playlist,
  type QualityPreference,
} from '../api/client'
import { AlbumCard } from '../components/AlbumCard'
import { PlaylistCard } from '../components/PlaylistCard'
import { Badge } from '../components/Badge'
import { Button } from '../components/Button'
import { CategoryChip, CategoryRow } from '../components/CategoryChip'
import { LibraryMark } from '../components/CoverCard'
import { Empty } from '../components/Empty'
import { ListRow, RowArt } from '../components/ListRow'
import { PageAction } from '../components/PageAction'
import { PageTitle } from '../components/PageTitle'
import { DownloadButton } from '../components/DownloadButton'
import { Modal } from '../components/Modal'
import { QualityPicker } from '../components/QualityPicker'
import { Sketch } from '../components/Sketch'
import { SortButton } from '../components/SortButton'
import { StaggeredItem, StaggeredList } from '../components/StaggeredList'
import { useAppSettings } from '../hooks/useAppSettings'
import { useDownloadQualityPrompt } from '../hooks/useDownloadQualityPrompt'
import { useEventStream } from '../hooks/useEventStream'
import { useLibraryPresence } from '../hooks/useLibraryPresence'
import { useSongJob } from '../hooks/useQueue'
import { useSort } from '../hooks/useSort'
import { cx } from '../lib/cx'
import { writeSort, type SortOption } from '../lib/sort'
import { getViewCache, setViewCache } from '../lib/viewCache'

type TabKey = CloudLibraryKind
type AnyItem = CloudLibraryAlbum | CloudLibraryPlaylist | CloudLibrarySong

type TabState<T> = {
  items: T[]
  // The order the items are in, which is not yet the picked one while that loads.
  order: string | null
  // What the server cut them from, see CloudLibraryPage.
  list: string | null
  total: number | null
  next: number | null
  loading: boolean
  loadingMore: boolean
  error: string | null
}

type AllTabs = {
  albums: TabState<CloudLibraryAlbum>
  playlists: TabState<CloudLibraryPlaylist>
  songs: TabState<CloudLibrarySong>
}

const PAGE_SIZE = 100
const TAB_KEYS: readonly TabKey[] = ['albums', 'playlists', 'songs']
const COUNT_KEYS: Record<TabKey, string> = {
  albums: 'library.albumCount',
  playlists: 'library.playlistCount',
  songs: 'cloudLibrary.songCount',
}

function isTabKey(value: string | null): value is TabKey {
  return value !== null && (TAB_KEYS as readonly string[]).includes(value)
}

function emptyTab<T>(): TabState<T> {
  return {
    items: [],
    order: null,
    list: null,
    total: null,
    next: 0,
    loading: false,
    loadingMore: false,
    error: null,
  }
}

const VIEW_TTL_MS = 5 * 60 * 1000
const viewKey = (kind: TabKey) => `cloud:${kind}`

function cachedTab<K extends TabKey>(kind: K): AllTabs[K] {
  return getViewCache<AllTabs[K]>(viewKey(kind), VIEW_TTL_MS) || (emptyTab() as AllTabs[K])
}

const fetchers = {
  albums: api.cloudLibraryAlbums,
  playlists: api.cloudLibraryPlaylists,
  songs: api.cloudLibrarySongs,
}

type TFn = (key: string, opts?: Record<string, unknown>) => string

function kindLowerLabel(t: TFn, kind: TabKey) {
  return kind === 'albums'
    ? t('cloudLibrary.albumsLower')
    : kind === 'playlists'
      ? t('cloudLibrary.playlistsLower')
      : t('cloudLibrary.songsLower')
}

function kindSingularLabel(t: TFn, kind: TabKey) {
  return kind === 'albums'
    ? t('cloudLibrary.kindSingularAlbum')
    : kind === 'playlists'
      ? t('cloudLibrary.kindSingularPlaylist')
      : t('cloudLibrary.kindSingularSong')
}

export function CloudLibraryPage() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const activeTab: TabKey = isTabKey(tabParam) ? tabParam : 'albums'
  const setActiveTab = useCallback(
    (tab: TabKey) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (tab === 'albums') next.delete('tab')
          else next.set('tab', tab)
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )
  const cachedHealth = getViewCache<CloudLibraryHealth>('cloud:health', 5 * 60 * 1000)
  const [health, setHealth] = useState<CloudLibraryHealth | null>(cachedHealth)
  // Until an order is picked none is asked for, and the list comes as Apple gives it.
  const playlistSorts: SortOption[] = [
    { key: 'default', label: t('sort.appleOrder'), dir: null },
    { key: 'added', label: t('sort.added'), dir: 'down', kind: 'date' },
    { key: 'title', label: t('sort.title'), dir: 'up' },
  ]
  const artistSorts: SortOption[] = [...playlistSorts, { key: 'artist', label: t('sort.artist'), dir: 'up' }]
  const sortOptions = activeTab === 'playlists' ? playlistSorts : artistSorts
  const sorts = {
    albums: useSort('cloud-albums', artistSorts),
    playlists: useSort('cloud-playlists', playlistSorts),
    songs: useSort('cloud-songs', artistSorts),
  }
  const [sort, setSort] = sorts[activeTab]
  const order = writeSort(sort)
  const ordersRef = useRef<Record<TabKey, string>>({
    albums: writeSort(sorts.albums[0]),
    playlists: writeSort(sorts.playlists[0]),
    songs: writeSort(sorts.songs[0]),
  })

  const [tabs, setTabs] = useState<AllTabs>(() => ({
    albums: cachedTab('albums'),
    playlists: cachedTab('playlists'),
    songs: cachedTab('songs'),
  }))
  const [confirmKind, setConfirmKind] = useState<TabKey | null>(null)
  const [bulkRunning, setBulkRunning] = useState<TabKey | null>(null)
  const [bulkProgress, setBulkProgress] = useState<{
    kind: TabKey
    scanned: number
    queued: number
  } | null>(null)
  const [bulkBanner, setBulkBanner] = useState<{
    kind: TabKey
    queued: number
    skippedExisting: number
    unsupported: number
  } | null>(null)
  const appSettings = useAppSettings()
  const [bulkQuality, setBulkQuality] = useState<QualityPreference>('flac')

  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const inFlightRef = useRef(new Set<string>())

  const checkHealth = useCallback(async (silent = false) => {
    // The page waits with its placeholders.
    if (!silent) setHealth(null)
    try {
      const h = await api.cloudLibraryHealth()
      setViewCache('cloud:health', h)
      setHealth(h)
    } catch (err: any) {
      setHealth({ available: false, reason: 'probe-failed', error: err?.message })
    }
  }, [])

  // 'reset' starts at the top, 'append' goes on, and 'sync' asks for the end of what is shown
  // again, which brings everything up to there when the list has changed.
  const loadPage = useCallback(
    async (kind: TabKey, mode: 'reset' | 'append' | 'sync', refresh = false) => {
      const fetcher = fetchers[kind] as (query: CloudLibraryQuery) => Promise<CloudPage<AnyItem>>
      const shown = tabs[kind]
      const offset = mode === 'reset' ? 0 : mode === 'append' ? shown.next ?? 0 : Math.max(0, shown.items.length - PAGE_SIZE)
      const list = mode === 'reset' ? null : shown.list
      const [asked] = sorts[kind]
      const { key, dir } = asked
      const order = writeSort(asked)
      // An answer for an order no longer picked is not drawn.
      const late = () => ordersRef.current[kind] !== order
      const inflight = inFlightRef.current
      const request = [kind, order, list, offset, refresh].join()
      if (late() || inflight.has(request)) return
      inflight.add(request)
      if (mode !== 'sync') {
        setTabs((prev) => ({
          ...prev,
          [kind]: { ...prev[kind], loading: mode === 'reset', loadingMore: mode === 'append', error: null },
        }))
      }
      try {
        const page = await fetcher({ offset, limit: PAGE_SIZE, list, refresh, sort: dir ? { key, dir } : undefined })
        if (late()) return
        setTabs((prev) => {
          const current = prev[kind]
          // The list was started over or went on meanwhile, and this no longer follows it.
          if (mode !== 'reset' && (current.list !== list || current.items.length !== shown.items.length)) return prev
          const nextTab = {
            items: [...current.items.slice(0, page.offset), ...page.items] as never,
            order,
            list: page.list,
            total: page.total,
            next: page.next,
            loading: mode === 'sync' && current.loading,
            loadingMore: false,
            error: null,
          }
          setViewCache(viewKey(kind), nextTab)
          return { ...prev, [kind]: nextTab }
        })
      } catch (err: any) {
        if (late() || mode === 'sync') return
        setTabs((prev) => ({
          ...prev,
          [kind]: {
            ...prev[kind],
            loading: false,
            loadingMore: false,
            error: err?.message || t('cloudLibrary.failedToLoad'),
          },
        }))
      } finally {
        inflight.delete(request)
      }
    },
    [tabs],
  )

  useEffect(() => {
    void checkHealth(Boolean(cachedHealth))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Doesn't wait for the health check: the list is usually there first.
  useEffect(() => {
    void loadPage(activeTab, tabs[activeTab].order === order ? 'sync' : 'reset')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, order, health?.available])

  useEffect(() => {
    const node = sentinelRef.current
    if (!node) return
    const tab = tabs[activeTab]
    if (tab.next === null || tab.order !== order || tab.loading || tab.loadingMore) return
    const obs = new IntersectionObserver((entries) => {
      const e = entries[0]
      if (e?.isIntersecting) {
        loadPage(activeTab, 'append')
      }
    }, { rootMargin: '300px' })
    obs.observe(node)
    return () => obs.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, order, tabs[activeTab].next, tabs[activeTab].loading, tabs[activeTab].loadingMore])

  useEventStream((type, data) => {
    if (type === 'cloud-library.updated') {
      const { kind, list } = data as { kind: TabKey; list: string }
      const shown = tabs[kind]
      if (shown.list && !shown.list.endsWith(list)) void loadPage(kind, 'sync')
      return
    }
    if (type === 'cloud-library.matched') {
      const { kind, items } = data as { kind: TabKey; items: Partial<CloudLibrarySong>[] }
      const found = new Map(items.map((item) => [item.libraryId, { ...item, downloadable: true }]))
      setTabs((prev) => {
        const items = prev[kind].items.map((it) => (found.has(it.libraryId) ? { ...it, ...found.get(it.libraryId) } : it))
        const nextTab = { ...prev[kind], items }
        if (nextTab.order) setViewCache(viewKey(kind), nextTab)
        return { ...prev, [kind]: nextTab }
      })
      return
    }
    if (type !== 'cloud-library.download-all.progress') return
    const payload = data as {
      kind: TabKey
      scanned: number
      queued: number
      done: boolean
    }
    if (payload.done) {
      setBulkProgress(null)
      return
    }
    setBulkProgress({
      kind: payload.kind,
      scanned: payload.scanned,
      queued: payload.queued,
    })
  })

  // What is shown stays until the new order is there.
  const changeSort = (next: typeof sort) => {
    setSort(next)
    ordersRef.current[activeTab] = writeSort(next)
    setTabs((prev) => ({
      ...prev,
      [activeTab]: { ...prev[activeTab], loading: false, loadingMore: false, error: null },
    }))
  }

  const refresh = () => loadPage(activeTab, 'reset', true)

  useEffect(() => {
    if (confirmKind && appSettings?.quality) setBulkQuality(appSettings.quality)
  }, [confirmKind, appSettings?.quality])

  const startDownloadAll = async () => {
    if (!confirmKind) return
    const kind = confirmKind
    const quality = appSettings?.promptForDownloadQuality ? bulkQuality : undefined
    setConfirmKind(null)
    setBulkRunning(kind)
    setBulkBanner(null)
    try {
      const res = await api.cloudLibraryDownloadAll(kind, quality)
      setBulkBanner({
        kind,
        queued: res.queued,
        skippedExisting: res.skippedExisting,
        unsupported: res.unsupported,
      })
    } catch (err: any) {
      setTabs((prev) => ({
        ...prev,
        [kind]: { ...prev[kind], error: err?.message || t('cloudLibrary.bulkDownloadFailed') },
      }))
    } finally {
      setBulkRunning(null)
      setBulkProgress(null)
    }
  }

  const activeState = tabs[activeTab]
  const hasItems = activeState.items.length > 0

  if (health && !health.available) {
    return <NotConnectedScreen reason={health.reason} error={health.error} onRetry={() => void checkHealth(false)} />
  }

  const neverFetched =
    activeState.total === null && activeState.items.length === 0 && !activeState.error
  const showSkeleton = (activeState.loading || neverFetched || activeState.next === 0) && !activeState.error && !hasItems
  const isEmpty = !hasItems && !showSkeleton && !activeState.error
  const totalLabel = activeState.total !== null ? activeState.total : activeState.items.length

  return (
    <div className="list-page">
      <div className="messages">
      <AnimatePresence>
        {bulkBanner && (
          <motion.div
            key="bulk-banner"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="message"
          >
            <div>
              {t('cloudLibrary.queuedPrefix')} <b>{bulkBanner.queued}</b> {kindLowerLabel(t, bulkBanner.kind)}.
              {bulkBanner.skippedExisting > 0 && (
                <span className="text-quiet"> · {t('cloudLibrary.alreadyInLibrary', { count: bulkBanner.skippedExisting })}</span>
              )}
              {bulkBanner.unsupported > 0 && (
                <span className="text-quiet"> · {t('cloudLibrary.notDownloadable', { count: bulkBanner.unsupported })}</span>
              )}{' '}
              <Link
                to="/"
              >
                {t('cloudLibrary.openActivity')}
              </Link>
            </div>
            <button
              type="button"
              onClick={() => setBulkBanner(null)}
              aria-label={t('cloudLibrary.dismissAriaLabel')}
              className="glyph h-9 w-9"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
      </div>

      <PageTitle
        tabs={
          <CategoryRow label={t('cloudLibrary.librarySectionAriaLabel')}>
            {TAB_KEYS.map((kind) => (
              <CategoryChip
                key={kind}
                label={t(`cloudLibrary.${kind}Label`)}
                active={activeTab === kind}
                onClick={() => setActiveTab(kind)}
              />
            ))}
          </CategoryRow>
        }
        aside={
          <PageAction
            icon={RefreshCw}
            label={t('cloudLibrary.refresh')}
            busy={activeState.loading}
            disabled={activeState.loading}
            onClick={refresh}
          />
        }
      >
        {t('cloudLibrary.pageTitle')}
      </PageTitle>

      {!isEmpty && (
        <div className="list-bar">
          <SortButton value={sort} options={sortOptions} onChange={changeSort} />
          {activeState.total !== null && (
            <span className="caption self-center">{t(COUNT_KEYS[activeTab], { count: activeState.total })}</span>
          )}
          {hasItems && (
            <div className="list-tools">
              <PageAction
                icon={bulkRunning === activeTab ? Loader2 : CloudDownload}
                label={
                  bulkRunning !== activeTab
                    ? t('cloudLibrary.downloadAll')
                    : bulkProgress
                      ? t('cloudLibrary.queueingProgress', { queued: bulkProgress.queued, scanned: bulkProgress.scanned })
                      : t('cloudLibrary.queueing')
                }
                busy={bulkRunning === activeTab}
                disabled={Boolean(bulkRunning)}
                onClick={() => setConfirmKind(activeTab)}
              />
            </div>
          )}
        </div>
      )}

      {activeState.error && (
        <div className="mb-3.5">
          <Badge variant="bad">{activeState.error}</Badge>
        </div>
      )}

      {showSkeleton ? (
        <Sketch kind={activeTab === 'songs' ? 'rows' : 'grid'} />
      ) : isEmpty ? (
        <Empty
          icon={Cloud}
          title={t('cloudLibrary.emptyTitle')}
          body={t('cloudLibrary.emptyBody', { kind: kindLowerLabel(t, activeTab) })}
        />
      ) : activeTab === 'albums' ? (
        <AlbumGrid items={tabs.albums.items} />
      ) : activeTab === 'playlists' ? (
        <PlaylistGrid items={tabs.playlists.items} />
      ) : (
        <SongList items={tabs.songs.items} />
      )}

      <div ref={sentinelRef} className="h-8 w-full" aria-hidden />
      {activeState.loadingMore && (
        <div className="flex justify-center py-4 text-xs text-quiet">
          <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
          {t('cloudLibrary.loadingMore')}
        </div>
      )}

      <Modal
        open={confirmKind !== null}
        onClose={() => setConfirmKind(null)}
        title={confirmKind && t('cloudLibrary.downloadAllHeading', { kind: kindLowerLabel(t, confirmKind) })}
        actions={
          <>
            <Button onClick={() => setConfirmKind(null)}>{t('cloudLibrary.cancel')}</Button>
            <Button onClick={startDownloadAll}>
              {totalLabel ? t('cloudLibrary.queueCount', { count: totalLabel }) : t('cloudLibrary.queueAll')}
            </Button>
          </>
        }
      >
        <p>
          {t('cloudLibrary.confirmDescription', {
            kind: confirmKind ? kindSingularLabel(t, confirmKind) : '',
            itemsNote: totalLabel ? t('cloudLibrary.confirmItemsNote', { count: totalLabel }) : '',
          })}
        </p>
        {appSettings?.promptForDownloadQuality && (
          <>
            <div>
              <h3 className="font-medium">{t('cloudLibrary.downloadQualityLabel')}</h3>
              <p className="text-quiet">{t('cloudLibrary.downloadQualityHint')}</p>
            </div>
            <QualityPicker value={bulkQuality} onChange={setBulkQuality} />
          </>
        )}
      </Modal>
    </div>
  )
}

function NotConnectedScreen({
  reason,
  error,
  onRetry,
}: {
  reason?: CloudLibraryHealth['reason']
  error?: string
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const headline =
    reason === 'token-rejected'
      ? t('cloudLibrary.tokenRejectedHeadline')
      : reason === 'probe-failed'
        ? t('cloudLibrary.probeFailedHeadline')
        : t('cloudLibrary.connectAccountHeadline')
  const body =
    reason === 'token-rejected'
      ? t('cloudLibrary.tokenRejectedBody')
      : reason === 'probe-failed'
        ? error || t('cloudLibrary.probeFailedBody')
        : t('cloudLibrary.connectAccountBody')
  return (
    <div className="list-page">
      <PageTitle>{t('cloudLibrary.pageTitle')}</PageTitle>
      <Empty icon={Cloud} title={headline} body={body}>
        <Link to="/settings/account" className="pill small quiet">
          {t('cloudLibrary.openSettings')}
        </Link>
        <Button onClick={onRetry} variant="ghost" className="!min-h-[34px]">
          <RefreshCw />
          {t('cloudLibrary.retry')}
        </Button>
      </Empty>
    </div>
  )
}

function AlbumGrid({ items }: { items: CloudLibraryAlbum[] }) {
  return (
    <StaggeredList className="card-grid">
      {items.map((it) => (
        <StaggeredItem key={it.libraryId}>
          <CloudAlbumTile item={it} />
        </StaggeredItem>
      ))}
    </StaggeredList>
  )
}

function CloudAlbumTile({ item }: { item: CloudLibraryAlbum }) {
  const { isAlbumInLibrary } = useLibraryPresence()
  const localAlbum = { id: item.catalogId || item.libraryId, name: item.name, artistName: item.artistName }
  const alreadyInLibrary = isAlbumInLibrary(localAlbum)

  if (!item.catalogId) {
    return <UnsupportedTile item={item} inLibrary={alreadyInLibrary} />
  }

  const album: Album = {
    id: item.catalogId,
    name: item.name,
    artistName: item.artistName,
    artworkTemplate: item.artworkTemplate,
    artworkColor: item.artworkColor || null,
    trackCount: item.trackCount,
  }

  return <AlbumCard album={album} alreadyInLibrary={alreadyInLibrary} />
}

function PlaylistGrid({ items }: { items: CloudLibraryPlaylist[] }) {
  return (
    <StaggeredList className="card-grid">
      {items.map((it) => {
        const playlist: Playlist = {
          id: it.catalogId || it.libraryId,
          name: it.name,
          curatorName: it.curatorName,
          artworkTemplate: it.artworkTemplate,
          artworkColor: it.artworkColor || null,
          description: it.description,
        }
        const libraryHref = it.catalogId
          ? `/playlist/${it.catalogId}`
          : `/playlist/library/${it.libraryId}`
        return (
          <StaggeredItem key={it.libraryId}>
            <PlaylistCard
              playlist={playlist}
              href={libraryHref}
              libraryId={it.catalogId ? null : it.libraryId}
              userCreatedBadge={it.isUserCreated}
            />
          </StaggeredItem>
        )
      })}
    </StaggeredList>
  )
}

function SongList({ items }: { items: CloudLibrarySong[] }) {
  return (
    <StaggeredList className="rows">
      {items.map((it) => (
        <StaggeredItem key={it.libraryId}>
          <CloudSongRow song={it} />
        </StaggeredItem>
      ))}
    </StaggeredList>
  )
}

function CloudSongRow({ song }: { song: CloudLibrarySong }) {
  const { t } = useTranslation()
  const { chooseDownloadQuality, qualityPrompt } = useDownloadQualityPrompt()
  const { isAlbumInLibrary, isSongInLibrary, verifySongPresence, verifyAlbumPresence, ready } =
    useLibraryPresence()
  const matching = useSongJob(song.catalogId || '', true)

  const albumCatalog = song.catalogAlbumId
  const songLookup = {
    id: song.catalogId || song.libraryId,
    name: song.name,
    artistName: song.artistName,
    albumName: song.albumName,
  }
  const albumLookup = song.albumName
    ? { id: albumCatalog || '', artistName: song.artistName, name: song.albumName }
    : null
  const alreadyInLibrary =
    isSongInLibrary(songLookup) || (albumLookup ? isAlbumInLibrary(albumLookup) : false)

  return (
    <>
      <ListRow
        art={<RowArt artwork={song.artworkTemplate} to={albumCatalog && `/album/${albumCatalog}`} fallback={<MusicNote />} />}
        title={albumCatalog ? <Link to={`/album/${albumCatalog}`}>{song.name}</Link> : song.name}
        by={song.artistName}
        more={song.albumName}
        end={
          alreadyInLibrary ? (
            <LibraryMark label={t('cloudLibrary.inLibraryLower')} />
          ) : !song.catalogId ? (
            <span className="text-xs text-quiet">{t('cloudLibrary.unavailable')}</span>
          ) : (
            <DownloadButton
              size="sm"
              className="row-tool"
              job={matching}
              onStart={async () => {
                if (!ready) {
                  if (await verifySongPresence(songLookup)) return false
                  if (albumLookup && (await verifyAlbumPresence(albumLookup))) return false
                }
                try {
                  const quality = await chooseDownloadQuality()
                  if (quality === false) return false
                  await api.enqueueSong(song.catalogId!, albumCatalog || null, undefined, quality)
                  return true
                } catch (err: any) {
                  if (/already in library/i.test(String(err?.message || ''))) return false
                  throw err
                }
              }}
              ariaLabel={t('cloudLibrary.downloadAriaLabel', { name: song.name })}
            />
          )
        }
      />
      {qualityPrompt}
    </>
  )
}

// One Apple Music has no page for: its cover and name, without a link.
function UnsupportedTile({ item, inLibrary }: { item: CloudLibraryAlbum; inLibrary: boolean }) {
  const { t } = useTranslation()
  const cover = artworkUrl(item.artworkTemplate, 300)
  return (
    <div className={cx('flex min-w-0 flex-col', !inLibrary && 'opacity-60')}>
      <div className="plate grid aspect-square w-full place-items-center overflow-hidden rounded-card">
        {cover ? (
          <img src={cover} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
        ) : (
          <MusicNote className="h-[34%] w-[34%]" />
        )}
      </div>
      <div className="pt-2 md:pb-1">
        <div className="truncate text-sm font-medium leading-[19px] md:leading-[18px]">{item.name}</div>
        <div className="truncate text-[12.5px] leading-4 text-quiet">
          {inLibrary && <LibraryMark label={t('cloudLibrary.inLibraryLower')} />}
          {inLibrary ? item.artistName : `${item.artistName} · ${t('cloudLibrary.unavailable')}`}
        </div>
      </div>
    </div>
  )
}
