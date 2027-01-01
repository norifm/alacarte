import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  CompactDisc as BookAudio,
  QuoteMessage as FileText,
  MusicNote as Music2,
  Refresh as RefreshCw,
  Trash as Trash2,
  WarningCircle as AlertCircle,
  Search,
  Xmark as X,
  NumberedListLeft as ListOrdered,
} from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { api, type LibraryAlbum, type LibraryPlaylist, type LibrarySingle } from '../api/client'
import { Badge } from '../components/Badge'
import { Button } from '../components/Button'
import { Modal } from '../components/Modal'
import { LibraryUpgrades } from '../components/LibraryUpgrades'
import { ResolvedMediaLink } from '../components/ResolvedMediaLink'
import { SortButton } from '../components/SortButton'
import { cx } from '../lib/cx'
import { formatNames } from '../lib/format'
import { sortItems, writeSort, type SortFields, type SortOption } from '../lib/sort'
import { PageTitle } from '../components/PageTitle'
import { Dots } from '../components/Dots'
import { useLibraryPresence } from '../hooks/useLibraryPresence'
import { useSort } from '../hooks/useSort'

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
  const [finding, setFinding] = useState(false)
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
      lyrics: singles.filter((s) => s.hasLyrics).length,
    }),
    [albums, singles, playlists],
  )

  const normalizedQuery = useMemo(() => deferredQuery.trim().toLowerCase(), [deferredQuery])
  const resetKey = `${writeSort(sort)}\u0000${normalizedQuery}`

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

  const removeSong = (item: LibrarySingle) => {
    setDeleteTarget({ kind: 'song', item })
  }

  const removeAlbum = (item: LibraryAlbum) => {
    setDeleteTarget({ kind: 'album', item })
  }

  const removePlaylist = (item: LibraryPlaylist) => {
    setDeleteTarget({ kind: 'playlist', item })
  }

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
  const showFind = finding || Boolean(query)
  const closeFind = () => {
    setFinding(false)
    setQuery('')
  }

  return (
    <div className="flex w-full flex-col gap-[var(--gap-section)]">
      <div className="flex flex-col gap-[var(--gap-section)]">
        <PageTitle
          sub={
            <span className="caption">
              {t('library.albumCount', { count: totals.albums })} ·{' '}
              {t('library.playlistCount', { count: totals.playlists })} ·{' '}
              {t('library.singleCount', { count: totals.singles })}
            </span>
          }
          aside={
            <>
              <FindField value={query} onChange={setQuery} className="hidden w-[226px] md:flex" />
              <button
                type="button"
                onClick={() => setFinding(true)}
                aria-label={t('library.find')}
                aria-expanded={showFind}
                className="glyph quiet h-11 w-11 md:hidden"
              >
                <Search className="h-[22px] w-[22px]" />
              </button>
              <Button onClick={() => void refresh(true)} disabled={refreshing} aria-label={t('library.refresh')} className="max-md:!px-3">
                <RefreshCw className={refreshing ? 'animate-spin' : ''} />
                <span className="max-md:hidden">{t('library.refresh')}</span>
              </Button>
            </>
          }
        >
          {t('nav.downloads')}
        </PageTitle>

        {/* On a phone the field opens from the glyph beside the title. */}
        {showFind && (
          <div className="flex items-center gap-1.5 md:hidden">
            <FindField value={query} onChange={setQuery} onClose={closeFind} autoFocus={finding} className="flex min-w-0 flex-1" />
            <button type="button" onClick={closeFind} aria-label={t('library.closeFind')} className="glyph quiet -mr-2 h-11 w-11">
              <X className="h-[22px] w-[22px]" />
            </button>
          </div>
        )}
      </div>

      <LibraryUpgrades onUpgraded={reloadQuietly} />

      {error && (
        <Badge variant="bad">
          <AlertCircle className="h-4 w-4" /> {error}
        </Badge>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Dots />
        </div>
      ) : (
        <div className="flex flex-col gap-[var(--gap-section)]">
          {albums.length + singles.length + playlists.length > 1 && (
            <div className="list-bar !mb-0">
              <SortButton value={sort} options={sortOptions} onChange={setSort} />
            </div>
          )}
          <section>
            <h2 className="section-title">{t('library.albums')}</h2>
            {albums.length === 0 ? (
              <p className="py-2 text-[15px] text-quiet">{t('library.noAlbumsFound')}</p>
            ) : visibleAlbums.length === 0 ? (
              <p className="py-2 text-[15px] text-quiet">{t('library.noAlbumsMatch')}</p>
            ) : (
              <div className="rows">
                {visibleAlbums.slice(0, albumSlice.limit).map((a) => (
                  <div
                    key={a.id}
                    className="flex min-h-[60px] items-center gap-3 rounded-[10px] md:rounded-[7px] py-2 pl-2 pr-1 transition-colors hover:bg-[var(--hover)]"
                  >
                    <ResolvedMediaLink
                      kind="album"
                      artistId={a.artistId}
                      artistName={a.artistName}
                      albumName={albumTitle(a)}
                      className="plate flex h-10 w-10 shrink-0 items-center justify-center rounded-cover"
                    >
                      <BookAudio className="h-5 w-5" />
                    </ResolvedMediaLink>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-base leading-[21px]">
                        <ResolvedMediaLink
                          kind="album"
                          artistId={a.artistId}
                          artistName={a.artistName}
                          albumName={albumTitle(a)}
                          className="hover:text-white transition-colors"
                        >
                          {albumTitle(a)}
                        </ResolvedMediaLink>
                      </div>
                      <div className="truncate text-[13px] text-quiet">
                        <ResolvedMediaLink
                          kind="artist"
                          artistId={a.artistId}
                          artistName={a.artistName}
                          className="hover:text-white transition-colors"
                        >
                          {a.artistName}
                        </ResolvedMediaLink>{' '}
                        ·{' '}
                        {a.hasLyrics && a.lyricsCount === a.trackCount
                          ? t('library.tracksWithLyrics', { count: a.trackCount })
                          : `${t('library.tracks', { count: a.trackCount })}${a.hasLyrics ? ` · ${t('library.withLyricsCount', { count: a.lyricsCount })}` : ''}`}
                        {a.formats?.length ? ` · ${formatNames(a.formats)}` : ''}
                      </div>
                    </div>
                    <Button variant="ghost" onClick={() => removeAlbum(a)} disabled={Boolean(busy[a.id])} className="!font-medium !text-quiet hover:!text-white">
                      <Trash2 />
                      {busy[a.id] ? t('library.deleting') : t('library.delete')}
                    </Button>
                  </div>
                ))}
                {albumSlice.hasMore && <div ref={albumSlice.sentinelRef} className="h-4 w-full" aria-hidden />}
              </div>
            )}
          </section>

          <section>
            <h2 className="section-title">{t('library.playlists')}</h2>
            {playlists.length === 0 ? (
              <p className="py-2 text-[15px] text-quiet">{t('library.noPlaylistsFound')}</p>
            ) : visiblePlaylists.length === 0 ? (
              <p className="py-2 text-[15px] text-quiet">{t('library.noPlaylistsMatch')}</p>
            ) : (
              <div className="rows">
                {visiblePlaylists.slice(0, playlistSlice.limit).map((p) => (
                  <div
                    key={p.id}
                    className="flex min-h-[60px] items-center gap-3 rounded-[10px] md:rounded-[7px] py-2 pl-2 pr-1 transition-colors hover:bg-[var(--hover)]"
                  >
                    <div className="plate flex h-10 w-10 shrink-0 items-center justify-center rounded-cover">
                      <ListOrdered className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-base leading-[21px]">{p.playlistName}</div>
                      <div className="truncate text-[13px] text-quiet">
                        {t('library.entryCount', { count: p.trackCount })} · {p.fileName}
                      </div>
                    </div>
                    <Button variant="ghost" onClick={() => removePlaylist(p)} disabled={Boolean(busy[p.id])} className="!font-medium !text-quiet hover:!text-white">
                      <Trash2 />
                      {busy[p.id] ? t('library.deleting') : t('library.delete')}
                    </Button>
                  </div>
                ))}
                {playlistSlice.hasMore && <div ref={playlistSlice.sentinelRef} className="h-4 w-full" aria-hidden />}
              </div>
            )}
          </section>

          <section>
            <h2 className="section-title">{t('library.singles')}</h2>
            {singles.length === 0 ? (
              <p className="py-2 text-[15px] text-quiet">{t('library.noSinglesFound')}</p>
            ) : visibleSingles.length === 0 ? (
              <p className="py-2 text-[15px] text-quiet">{t('library.noSinglesMatch')}</p>
            ) : (
              <div className="rows">
                {visibleSingles.slice(0, singleSlice.limit).map((s) => (
                  <div
                    key={s.id}
                    className="flex min-h-[60px] items-center gap-3 rounded-[10px] md:rounded-[7px] py-2 pl-2 pr-1 transition-colors hover:bg-[var(--hover)]"
                  >
                    <div className="plate flex h-10 w-10 shrink-0 items-center justify-center rounded-cover">
                      <Music2 className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-base leading-[21px]">{s.songName}</div>
                      <div className="truncate text-[13px] text-quiet">
                        <ResolvedMediaLink
                          kind="artist"
                          artistId={s.artistId}
                          artistName={s.artistName}
                          className="hover:text-white transition-colors"
                        >
                          {s.artistName}
                        </ResolvedMediaLink>
                        {s.format ? ` · ${formatNames([s.format])}` : ''}
                      </div>
                    </div>
                    <div
                      className={cx(
                        'inline-flex shrink-0 select-none items-center gap-1.5 px-2 text-[13px] font-medium',
                        s.hasLyrics ? 'text-white' : 'text-quiet',
                      )}
                      title={s.hasLyrics ? t('library.lyricsSidecarAvailable') : t('library.noLyricsSidecar')}
                    >
                      <FileText className="h-3.5 w-3.5" />
                      {s.hasLyrics ? t('library.lyrics') : t('library.noLyrics')}
                    </div>
                    <Button variant="ghost" onClick={() => removeSong(s)} disabled={Boolean(busy[s.id])} className="!font-medium !text-quiet hover:!text-white">
                      <Trash2 />
                      {busy[s.id] ? t('library.deleting') : t('library.delete')}
                    </Button>
                  </div>
                ))}
                {singleSlice.hasMore && <div ref={singleSlice.sentinelRef} className="h-4 w-full" aria-hidden />}
              </div>
            )}
          </section>
        </div>
      )}

      <Modal
        open={Boolean(deleteTarget)}
        onClose={closeDeleteModal}
        className="max-w-md p-[var(--pad-dialog)]"
        label={t('library.confirmDeleteLabel')}
        placement="center"
      >
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Badge variant="bad">
              <AlertCircle className="h-3.5 w-3.5" />
              {t('library.confirmDeleteBadge')}
            </Badge>
          </div>

          {deleteTarget?.kind === 'album' ? (
            <>
              <h3 className="text-[19px] font-semibold leading-[26px] md:text-[17px] md:leading-[22px]">
                {t('library.deleteAlbumTitle', { name: albumTitle(deleteTarget.item) })}
              </h3>
              <p className="text-sm text-quiet">
                {t('library.deleteAlbumBody', { artist: deleteTarget.item.artistName })}
              </p>
            </>
          ) : deleteTarget?.kind === 'song' ? (
            <>
              <h3 className="text-[19px] font-semibold leading-[26px] md:text-[17px] md:leading-[22px]">
                {t('library.deleteSongTitle', { name: deleteTarget.item.songName })}
              </h3>
              <p className="text-sm text-quiet">
                {t('library.deleteSongBody')}
              </p>
            </>
          ) : deleteTarget?.kind === 'playlist' ? (
            <>
              <h3 className="text-[19px] font-semibold leading-[26px] md:text-[17px] md:leading-[22px]">
                {t('library.deletePlaylistTitle', { name: deleteTarget.item.playlistName })}
              </h3>
              <p className="text-sm text-quiet">
                {t('library.deletePlaylistBody', { name: deleteTarget.item.playlistName })}
              </p>
            </>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button onClick={closeDeleteModal}>{t('library.cancel')}</Button>
            <Button
              onClick={confirmDelete}
              disabled={!deleteTarget}
              variant="ghost" className="!text-rose-500"
            >
              {t('library.delete')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}

function FindField({ value, onChange, onClose, autoFocus, className }: {
  value: string
  onChange: (value: string) => void
  onClose?: () => void
  autoFocus?: boolean
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <label className={cx('field items-center gap-2 !px-3.5 text-quiet md:rounded-[17px]', className)}>
      <Search className="h-[19px] w-[19px] shrink-0" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onClose?.()}
        placeholder={t('library.find')}
        aria-label={t('library.find')}
        autoFocus={autoFocus}
        className="min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-quiet md:text-[13px] [&::-webkit-search-cancel-button]:hidden"
      />
    </label>
  )
}
