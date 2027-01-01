import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  CompactDisc,
  MusicNote,
  NavArrowRight,
  Playlist,
  Refresh,
  Search,
  Trash,
  WarningCircle,
} from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import {
  api,
  libraryCoverUrl,
  type LibraryAlbum,
  type LibraryPlaylist,
  type LibrarySingle,
} from '../api/client'
import { Badge } from '../components/Badge'
import { Button } from '../components/Button'
import { CategoryChip, CategoryRow } from '../components/CategoryChip'
import { Empty } from '../components/Empty'
import { useFind } from '../components/FindField'
import { ListRow, Picture, RowArt } from '../components/ListRow'
import { Modal } from '../components/Modal'
import { LibraryUpgrades } from '../components/LibraryUpgrades'
import { ResolvedMediaLink } from '../components/ResolvedMediaLink'
import { SortButton } from '../components/SortButton'
import { formatNames } from '../lib/format'
import { sortItems, writeSort, type SortFields, type SortOption } from '../lib/sort'
import { PageTitle } from '../components/PageTitle'
import { PageAction } from '../components/PageAction'
import { Sketch } from '../components/Sketch'
import { useLibraryPresence } from '../hooks/useLibraryPresence'
import { useSort } from '../hooks/useSort'

const KINDS = ['albums', 'playlists', 'singles'] as const
type Kind = (typeof KINDS)[number]
const TABS = ['all', ...KINDS] as const
type Tab = (typeof TABS)[number]
/** How many of each kind All shows; the title opens the rest. */
const SHORT = 8

type LibraryItem = LibraryAlbum | LibrarySingle | LibraryPlaylist
type BusyMap = Record<string, boolean>
type DeleteTarget =
  | { kind: 'album'; item: LibraryAlbum }
  | { kind: 'song'; item: LibrarySingle }
  | { kind: 'playlist'; item: LibraryPlaylist }
  | null

const INITIAL_VISIBLE = 80
const LOAD_MORE_STEP = 120

// The tagged album name; the folder name may carry a scheme's decoration
// ("Meta - EP (2021)") or a hand rename.
function albumTitle(album: LibraryAlbum) {
  return album.title || album.albumName
}

function matchesQuery(query: string, ...fields: Array<string | undefined>) {
  if (!query) return true
  return fields.some((field) => String(field || '').toLowerCase().includes(query))
}

const added = { kind: 'count', of: (item: { addedAt?: number }) => item.addedAt || null } as const
const ALBUM_FIELDS: SortFields<LibraryAlbum> = {
  added,
  title: { kind: 'text', of: albumTitle },
  artist: { kind: 'text', of: (a) => a.artistName },
}
const SINGLE_FIELDS: SortFields<LibrarySingle> = {
  added,
  title: { kind: 'text', of: (s) => s.songName },
  artist: { kind: 'text', of: (s) => s.artistName },
}
const playlistName = (p: LibraryPlaylist) => p.playlistName
// A playlist has no artist, so that order lists them by name.
const PLAYLIST_FIELDS: SortFields<LibraryPlaylist> = {
  added,
  title: { kind: 'text', of: playlistName },
  artist: { kind: 'text', of: playlistName },
}

// Progressively mounts long lists in chunks as the user scrolls so libraries
// with thousands of albums render immediately and filter at 60fps.
function useProgressiveCount(total: number, resetKey: string) {
  const [limit, setLimit] = useState(INITIAL_VISIBLE)
  const sentinelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setLimit(INITIAL_VISIBLE)
  }, [resetKey])

  const hasMore = limit < total

  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !hasMore) return
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setLimit((prev) => Math.min(total, prev + LOAD_MORE_STEP))
        }
      },
      { rootMargin: '600px' },
    )
    obs.observe(node)
    return () => obs.disconnect()
    // Asked again after each step: the end may still be in sight.
  }, [hasMore, total, limit])

  return { limit, hasMore, sentinelRef }
}

export function LibraryPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const tab = TABS.find((key) => key === params.get('tab')) ?? 'all'
  const setTab = (next: Tab) => setParams(next === 'all' ? {} : { tab: next }, { replace: true })
  const {
    albums: sharedAlbums,
    singles: sharedSingles,
    playlists: sharedPlaylists,
    loading: presenceLoading,
    ready,
    error: presenceError,
    refreshLibraryPresence,
  } = useLibraryPresence()

  const sortOptions: SortOption[] = [
    { key: 'added', label: t('sort.added'), dir: 'down', kind: 'date' },
    { key: 'title', label: t('sort.title'), dir: 'up' },
    { key: 'artist', label: t('sort.artist'), dir: 'up' },
  ]
  const [sort, setSort] = useSort('library', sortOptions)
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [refreshing, setRefreshing] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState<BusyMap>({})
  const [deletedIds, setDeletedIds] = useState<Record<string, true>>({})
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>(null)

  const albums = useMemo(
    () => (Object.keys(deletedIds).length ? sharedAlbums.filter((a) => !deletedIds[a.id]) : sharedAlbums),
    [sharedAlbums, deletedIds],
  )
  const singles = useMemo(
    () => (Object.keys(deletedIds).length ? sharedSingles.filter((s) => !deletedIds[s.id]) : sharedSingles),
    [sharedSingles, deletedIds],
  )
  const playlists = useMemo(
    () => (Object.keys(deletedIds).length ? sharedPlaylists.filter((p) => !deletedIds[p.id]) : sharedPlaylists),
    [sharedPlaylists, deletedIds],
  )

  // Not every change is announced (artist links, lyrics, files added by hand),
  // so opening the page checks. When nothing changed that is a 304.
  useEffect(() => {
    if (ready || presenceError) void refreshLibraryPresence(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A deleted item stays hidden until a list without it arrives; an answer from
  // before the delete may still have it.
  useEffect(() => {
    setDeletedIds((prev) => {
      const hidden = Object.keys(prev)
      if (hidden.length === 0) return prev
      const listed = new Set([...sharedAlbums, ...sharedSingles, ...sharedPlaylists].map((item) => item.id))
      const next = hidden.filter((id) => listed.has(id))
      if (next.length === hidden.length) return prev
      return Object.fromEntries(next.map((id) => [id, true as const]))
    })
  }, [sharedAlbums, sharedSingles, sharedPlaylists])

  const refresh = useCallback(
    async (force = true) => {
      setRefreshing(true)
      setActionError(null)
      try {
        await refreshLibraryPresence(force)
        setDeletedIds({})
      } catch (err: any) {
        setActionError(err?.message || t('library.loadFailed'))
      } finally {
        setRefreshing(false)
      }
    },
    [refreshLibraryPresence, t],
  )

  const reloadQuietly = useCallback(() => {
    void refreshLibraryPresence(false)
  }, [refreshLibraryPresence])

  const totals = useMemo(
    () => ({
      albums: albums.length,
      singles: singles.length,
      playlists: playlists.length,
    }),
    [albums, singles, playlists],
  )

  const normalizedQuery = useMemo(() => deferredQuery.trim().toLowerCase(), [deferredQuery])
  const resetKey = `${tab}\u0000${writeSort(sort)}\u0000${normalizedQuery}`

  const visibleAlbums = useMemo(() => {
    const filtered = normalizedQuery
      ? albums.filter((a) =>
          matchesQuery(normalizedQuery, albumTitle(a), a.albumName, a.artistName, a.relPath),
        )
      : albums
    return sortItems(filtered, sort, ALBUM_FIELDS, albumTitle)
  }, [albums, normalizedQuery, sort])

  const visibleSingles = useMemo(() => {
    const filtered = normalizedQuery
      ? singles.filter((s) =>
          matchesQuery(normalizedQuery, s.songName, s.artistName, s.relPath),
        )
      : singles
    return sortItems(filtered, sort, SINGLE_FIELDS, (s) => s.songName)
  }, [singles, normalizedQuery, sort])

  const visiblePlaylists = useMemo(() => {
    const filtered = normalizedQuery
      ? playlists.filter((p) =>
          matchesQuery(
            normalizedQuery,
            p.playlistName,
            p.fileName,
            p.relPath,
            p.catalogPlaylistId ?? undefined,
            p.libraryPlaylistId ?? undefined,
          ),
        )
      : playlists
    return sortItems(filtered, sort, PLAYLIST_FIELDS, playlistName)
  }, [playlists, normalizedQuery, sort])

  const albumSlice = useProgressiveCount(visibleAlbums.length, resetKey)
  const playlistSlice = useProgressiveCount(visiblePlaylists.length, resetKey)
  const singleSlice = useProgressiveCount(visibleSingles.length, resetKey)

  const closeDeleteModal = () => {
    setDeleteTarget(null)
  }

  const confirmDelete = () => {
    if (!deleteTarget) return

    const target = deleteTarget
    const targetId = target.item.id

    setActionError(null)
    setDeleteTarget(null)
    setBusy((prev) => ({ ...prev, [targetId]: true }))
    setDeletedIds((prev) => ({ ...prev, [targetId]: true }))

    ;(async () => {
      try {
        if (target.kind === 'album') {
          await api.deleteLibraryAlbum(target.item.relPath)
        } else if (target.kind === 'song') {
          await api.deleteLibrarySong(target.item.relPath)
        } else {
          await api.deleteLibraryPlaylist(target.item.relPath)
        }
        await refreshLibraryPresence(false)
      } catch (err: any) {
        setActionError(err?.message || t('library.deleteFailed'))
        setDeletedIds((prev) => {
          const next = { ...prev }
          delete next[targetId]
          return next
        })
      } finally {
        setBusy((prev) => {
          const next = { ...prev }
          delete next[targetId]
          return next
        })
      }
    })()
  }

  const error = actionError || presenceError
  const loading = !ready && presenceLoading
  const find = useFind({ value: query, onChange: setQuery, label: t('library.find') })

  const artistLink = (item: LibraryAlbum | LibrarySingle) => (
    <ResolvedMediaLink kind="artist" artistId={item.artistId} artistName={item.artistName}>
      {item.artistName}
    </ResolvedMediaLink>
  )
  const deleteButton = (item: LibraryItem, name: string, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      disabled={Boolean(busy[item.id])}
      aria-label={t('library.deleteNamed', { name })}
      data-hint={t('library.delete')}
      className="glyph row-tool"
    >
      <Trash />
    </button>
  )

  const deleteWords = (target: NonNullable<DeleteTarget>) => {
    if (target.kind === 'album') {
      return {
        title: t('library.deleteAlbumTitle', { name: albumTitle(target.item) }),
        body: t('library.deleteAlbumBody', { artist: target.item.artistName }),
      }
    }
    if (target.kind === 'song') {
      return { title: t('library.deleteSongTitle', { name: target.item.songName }), body: t('library.deleteSongBody') }
    }
    const name = target.item.playlistName
    return { title: t('library.deletePlaylistTitle', { name }), body: t('library.deletePlaylistBody', { name }) }
  }

  const parts = {
    albums: {
      items: visibleAlbums,
      slice: albumSlice,
      total: totals.albums,
      count: t('library.albumCount', { count: totals.albums }),
      none: t('library.noAlbumsFound'),
      icon: CompactDisc,
      row: (a: LibraryAlbum) => {
        const link = { kind: 'album', artistId: a.artistId, artistName: a.artistName, albumName: albumTitle(a) } as const
        return (
          <ListRow
            key={a.id}
            art={
              <ResolvedMediaLink {...link} className="row-art plate">
                <Picture src={libraryCoverUrl(a)} fallback={<CompactDisc />} />
              </ResolvedMediaLink>
            }
            title={<ResolvedMediaLink {...link}>{albumTitle(a)}</ResolvedMediaLink>}
            by={artistLink(a)}
            more={[
              a.hasLyrics && a.lyricsCount === a.trackCount
                ? t('library.tracksWithLyrics', { count: a.trackCount })
                : t('library.tracks', { count: a.trackCount }),
              a.hasLyrics && a.lyricsCount !== a.trackCount && t('library.withLyricsCount', { count: a.lyricsCount }),
              a.formats?.length && formatNames(a.formats),
            ]
              .filter(Boolean)
              .join(' · ')}
            end={deleteButton(a, albumTitle(a), () => setDeleteTarget({ kind: 'album', item: a }))}
          />
        )
      },
    },
    playlists: {
      items: visiblePlaylists,
      slice: playlistSlice,
      total: totals.playlists,
      count: t('library.playlistCount', { count: totals.playlists }),
      none: t('library.noPlaylistsFound'),
      icon: Playlist,
      row: (p: LibraryPlaylist) => {
        const to = p.catalogPlaylistId
          ? `/playlist/${p.catalogPlaylistId}`
          : p.libraryPlaylistId && `/playlist/library/${p.libraryPlaylistId}`
        return (
          <ListRow
            key={p.id}
            art={<RowArt to={to} fallback={<Playlist />} />}
            title={to ? <Link to={to}>{p.playlistName}</Link> : p.playlistName}
            by={t('library.entryCount', { count: p.trackCount })}
            more={p.fileName}
            end={deleteButton(p, p.playlistName, () => setDeleteTarget({ kind: 'playlist', item: p }))}
          />
        )
      },
    },
    singles: {
      items: visibleSingles,
      slice: singleSlice,
      total: totals.singles,
      count: t('library.singleCount', { count: totals.singles }),
      none: t('library.noSinglesFound'),
      icon: MusicNote,
      row: (s: LibrarySingle) => (
        <ListRow
          key={s.id}
          art={<RowArt src={libraryCoverUrl(s)} fallback={<MusicNote />} />}
          title={s.songName}
          by={artistLink(s)}
          more={[s.hasLyrics ? t('library.lyrics') : t('library.noLyrics'), s.format && formatNames([s.format])]
            .filter(Boolean)
            .join(' · ')}
          end={deleteButton(s, s.songName, () => setDeleteTarget({ kind: 'song', item: s }))}
        />
      ),
    },
  }
  const rows = (kind: Kind, limit: number) =>
    (parts[kind].items as never[]).slice(0, limit).map(parts[kind].row as (item: never) => React.ReactNode)

  const all = KINDS.reduce((n, kind) => n + parts[kind].total, 0)
  // All names only the kinds it has something of.
  const listed = (tab === 'all' ? KINDS : [tab]).filter((kind) => parts[kind].items.length > 0)
  const shownTotal = tab === 'all' ? all : parts[tab].total

  return (
    <div className="list-page">
      <PageTitle
        line={find.line}
        aside={
          <>
            {find.glyph}
            <PageAction
              icon={Refresh}
              label={t('library.refresh')}
              busy={refreshing}
              disabled={refreshing}
              onClick={() => void refresh(true)}
            />
            {find.field}
          </>
        }
        tabs={
          <CategoryRow label={t('cloudLibrary.librarySectionAriaLabel')}>
            {TABS.map((key) => (
              <CategoryChip
                key={key}
                label={t(key === 'all' ? 'search.showAll' : `library.${key}`)}
                active={tab === key}
                onClick={() => setTab(key)}
              />
            ))}
          </CategoryRow>
        }
      >
        {t('nav.downloads')}
      </PageTitle>

      {error && (
        <div className="mb-3.5">
          <Badge variant="bad">
            <WarningCircle className="h-4 w-4" /> {error}
          </Badge>
        </div>
      )}

      {shownTotal > 0 && (
        <div className="list-bar">
          <SortButton value={sort} options={sortOptions} onChange={setSort} />
          {tab !== 'all' && <span className="caption self-center">{parts[tab].count}</span>}
          <div className="list-tools">
            <LibraryUpgrades onUpgraded={reloadQuietly} />
          </div>
        </div>
      )}

      {loading ? (
        <Sketch kind="rows" />
      ) : shownTotal === 0 ? (
        <Empty
          icon={tab === 'all' ? CompactDisc : parts[tab].icon}
          title={tab === 'all' ? t('cloudLibrary.emptyTitle') : parts[tab].none}
        />
      ) : listed.length === 0 ? (
        <Empty icon={Search} title={t('search.nothingFound')} body={t('library.nothingHas', { query: deferredQuery.trim() })} />
      ) : tab === 'all' ? (
        listed.map((kind) => {
          const { items, total, slice } = parts[kind]
          const more = items.length > SHORT
          // The title opens the whole list when only its start is here.
          const heading = (
            <span className="min-w-0 flex-1 truncate">
              {t(`library.${kind}`)}
              <span className="count ml-2">{normalizedQuery ? items.length : total}</span>
            </span>
          )
          return (
            <section key={kind}>
              <h2 className="section-title">
                {more ? (
                  <button type="button" onClick={() => setTab(kind)} className="flex w-full items-center gap-2 text-left">
                    {heading}
                    <NavArrowRight className="h-5 w-5 text-quiet" aria-hidden />
                  </button>
                ) : (
                  heading
                )}
              </h2>
              <div className="rows">{rows(kind, Math.min(SHORT, slice.limit))}</div>
            </section>
          )
        })
      ) : (
        <div className="rows">
          {rows(tab, parts[tab].slice.limit)}
          {parts[tab].slice.hasMore && <div ref={parts[tab].slice.sentinelRef} className="h-4 w-full" aria-hidden />}
        </div>
      )}

      <Modal
        open={Boolean(deleteTarget)}
        onClose={closeDeleteModal}
        title={deleteTarget && deleteWords(deleteTarget).title}
        actions={
          <>
            <Button onClick={closeDeleteModal}>{t('library.cancel')}</Button>
            <Button onClick={confirmDelete}>{t('library.delete')}</Button>
          </>
        }
      >
        <p>{deleteTarget && deleteWords(deleteTarget).body}</p>
      </Modal>
    </div>
  )
}
