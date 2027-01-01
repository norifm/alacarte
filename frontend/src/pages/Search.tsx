import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  Search as SearchIcon,
  Xmark as X,
  NavArrowRight,
} from 'iconoir-react'

import { api, artworkUrl, type Album, type Artist, type Song, type Playlist } from '../api/client'
import { AlbumCard } from '../components/AlbumCard'
import { PlaylistCard } from '../components/PlaylistCard'
import { Badge } from '../components/Badge'
import { CategoryChip, CategoryRow } from '../components/CategoryChip'
import { PageTitle } from '../components/PageTitle'
import { DownloadButton } from '../components/DownloadButton'
import { ResolvedMediaLink } from '../components/ResolvedMediaLink'
import { SortButton } from '../components/SortButton'
import { StaggeredList, StaggeredItem } from '../components/StaggeredList'
import { useDownloadQualityPrompt } from '../hooks/useDownloadQualityPrompt'
import { useLibraryPresence } from '../hooks/useLibraryPresence'
import { useSongJob } from '../hooks/useQueue'
import { useSort } from '../hooks/useSort'
import { useTouchMode } from '../hooks/useTouchMode'
import { stripYear } from '../lib/format'
import { cx } from '../lib/cx'
import { sortItems, type SortFields, type SortOption } from '../lib/sort'
import { getViewCache, setViewCache } from '../lib/viewCache'

type Results = {
  albums: Album[]
  artists: Artist[]
  songs: Song[]
  playlists: Playlist[]
}

const EMPTY: Results = { albums: [], artists: [], songs: [], playlists: [] }

type Category = 'albums' | 'artists' | 'songs' | 'playlists'
const ALL_CATS: Category[] = ['albums', 'artists', 'songs', 'playlists']
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000

const RELEASE_FIELDS: SortFields<Album | Song> = {
  released: { kind: 'date', of: (x) => x.releaseDate },
  title: { kind: 'text', of: (x) => x.name },
  artist: { kind: 'text', of: (x) => x.artistName },
}
// Playlists have neither a date nor an artist, so those orders leave them as found.
const PLAYLIST_FIELDS: SortFields<Playlist> = { title: { kind: 'text', of: (p) => p.name } }

const getCachedSearch = (term: string) => getViewCache<Results>(`search:${term}`, SEARCH_CACHE_TTL_MS)

function parseCats(param: string | null): Category[] {
  if (!param) return ALL_CATS
  const parts = param
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is Category => ALL_CATS.includes(s as Category))
  return parts.length ? parts : ALL_CATS
}

export function SearchPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const urlQ = params.get('q') ?? ''
  const cats = useMemo(() => parseCats(params.get('cats')), [params])
  const catSet = useMemo(() => new Set(cats), [cats])

  // The query is the address's: the top bar's search pill writes it, and on a phone the field here does.
  const q = urlQ
  const setQ = (value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (value) next.set('q', value)
        else next.delete('q')
        return next
      },
      { replace: true },
    )
  const [results, setResults] = useState<Results>(
    () => getCachedSearch(urlQ.trim()) ?? EMPTY,
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const trimmed = useMemo(() => q.trim(), [q])


  useEffect(() => {
    if (!trimmed) {
      setResults(EMPTY)
      setError(null)
      return
    }
    const cached = getCachedSearch(trimmed)
    if (cached) {
      setResults(cached)
      setError(null)
      setLoading(false)
      return
    }

    const ctl = new AbortController()
    const timer = setTimeout(async () => {
      setLoading(true)
      setError(null)
      try {
        const r = await api.search(trimmed)
        if (ctl.signal.aborted) return
        if (r.redirect) {
          navigate(r.redirect, { replace: true })
          return
        }
        const next = {
          albums: r.albums,
          artists: r.artists,
          songs: r.songs,
          playlists: r.playlists ?? [],
        }
        setViewCache(`search:${trimmed}`, next)
        setResults(next)
      } catch (err: any) {
        if (!ctl.signal.aborted) setError(err?.message || t('search.searchFailed'))
      } finally {
        if (!ctl.signal.aborted) setLoading(false)
      }
    }, 300)
    return () => {
      ctl.abort()
      clearTimeout(timer)
    }
  }, [trimmed, navigate])

  useEffect(() => {
    if (!matchMedia('(min-width: 768px)').matches) inputRef.current?.focus()
  }, [])

  const sortOptions: SortOption[] = [
    { key: 'relevance', label: t('sort.relevance'), dir: null },
    { key: 'released', label: t('sort.released'), dir: 'down', kind: 'date' },
    { key: 'title', label: t('sort.title'), dir: 'up' },
    { key: 'artist', label: t('sort.artist'), dir: 'up' },
  ]
  const [sort, setSort] = useSort('search', sortOptions)
  const sorted = useMemo(
    () => ({
      albums: sortItems(results.albums, sort, RELEASE_FIELDS, (a) => a.name),
      songs: sortItems(results.songs, sort, RELEASE_FIELDS, (s) => s.name),
      playlists: sortItems(results.playlists, sort, PLAYLIST_FIELDS, (p) => p.name),
    }),
    [results, sort],
  )

  const allCatsSelected = cats.length === ALL_CATS.length
  // Beside other kinds only the first songs show: the first of all the ones found, in the order picked.
  const shownSongs = sorted.songs.slice(0, cats.length === 1 ? 50 : 10)
  const sortable =
    (catSet.has('albums') && results.albums.length > 1) ||
    (catSet.has('songs') && results.songs.length > 1) ||
    (catSet.has('playlists') && results.playlists.length > 1)

  const selectAllCats = () => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('cats')
        return next
      },
      { replace: true },
    )
  }

  const showOnly = (c: Category) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('cats', c)
        return next
      },
      { replace: true },
    )

  const toggleCat = (c: Category) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        const isAll = cats.length === ALL_CATS.length
        let newCats: Category[]
        if (isAll) {
          newCats = [c]
        } else if (catSet.has(c)) {
          newCats = cats.filter((x) => x !== c)
          if (newCats.length === 0) newCats = ALL_CATS
        } else {
          newCats = [...cats, c]
        }
        const ordered = ALL_CATS.filter((x) => newCats.includes(x))
        if (ordered.length === ALL_CATS.length) next.delete('cats')
        else next.set('cats', ordered.join(','))
        return next
      },
      { replace: true },
    )
  }

  return (
    <div className="flex w-full flex-col gap-[var(--gap-section)]">
      <PageTitle>{t('nav.search')}</PageTitle>
      <label className="field flex items-center gap-2 !px-3.5 text-quiet md:hidden">
        <SearchIcon className="h-[19px] w-[19px] shrink-0" />
        <input
          ref={inputRef}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('search.searchPlaceholder')}
          className="min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-quiet [&::-webkit-search-cancel-button]:hidden"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        {q && (
          <button
            type="button"
            onClick={() => setQ('')}
            className="glyph quiet -mr-2 h-9 w-9"
            aria-label={t('search.clearAriaLabel')}
          >
            <X className="h-[18px] w-[18px]" />
          </button>
        )}
      </label>

      {error && <Badge variant="bad">{error}</Badge>}

      {!trimmed && (
        <div className="empty-note font-medium text-quiet">
          <SearchIcon className="mb-3.5 box-content h-8 w-8 rounded-full bg-[var(--veil)] p-5" />
          {t('search.emptyStateHint')}
        </div>
      )}

      {trimmed && (
        <>
          <div className="flex flex-col gap-1">
            <CategoryRow label={t('search.filterResultsAriaLabel')}>
              <CategoryChip label={t('search.showAll')} active={allCatsSelected} onClick={selectAllCats} />
              {ALL_CATS.map((c) => (
                <CategoryChip key={c} label={t(`search.${c}`)} active={!allCatsSelected && catSet.has(c)} onClick={() => toggleCat(c)} count={results[c].length} />
              ))}
            </CategoryRow>
            {sortable && (
              <div className="list-bar !mb-0">
                <SortButton value={sort} options={sortOptions} onChange={setSort} />
              </div>
            )}
          </div>

          {catSet.has('albums') && (
            <Section title={loading ? t('search.albumsSearching') : t('search.albums')} empty={results.albums.length === 0 && !loading}>
              <StaggeredList className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-3 gap-y-5 md:grid-cols-[repeat(auto-fill,minmax(170px,1fr))]">
                {sorted.albums.map((a) => (
                  <StaggeredItem key={a.id}>
                    <AlbumCard album={a} />
                  </StaggeredItem>
                ))}
              </StaggeredList>
            </Section>
          )}

          {catSet.has('artists') && (
            <Section title={t('search.artists')} empty={results.artists.length === 0}>
              <StaggeredList className="flex flex-wrap gap-2">
                {results.artists.map((a) => (
                  <StaggeredItem key={a.id}>
                    <Link to={`/artist/${a.id}`} className="pill small quiet">
                      {a.name}
                    </Link>
                  </StaggeredItem>
                ))}
              </StaggeredList>
            </Section>
          )}

          {catSet.has('songs') && (
            <Section
              title={t('search.songs')}
              empty={results.songs.length === 0}
              onShowAll={shownSongs.length < results.songs.length ? () => showOnly('songs') : undefined}
            >
              <StaggeredList className="rows">
                {shownSongs.map((s) => (
                  <StaggeredItem key={s.id}>
                    <SongRow song={s} />
                  </StaggeredItem>
                ))}
              </StaggeredList>
            </Section>
          )}

          {catSet.has('playlists') && (
            <Section title={loading ? t('search.playlistsSearching') : t('search.playlists')} empty={results.playlists.length === 0 && !loading}>
              <StaggeredList className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-3 gap-y-5 md:grid-cols-[repeat(auto-fill,minmax(170px,1fr))]">
                {sorted.playlists.map((p) => (
                  <StaggeredItem key={p.id}>
                    <PlaylistCard playlist={p} />
                  </StaggeredItem>
                ))}
              </StaggeredList>
            </Section>
          )}
        </>
      )}
    </div>
  )
}

function Section({ title, children, empty, onShowAll }: { title: string; empty?: boolean; onShowAll?: () => void; children: React.ReactNode }) {
  if (empty) return null
  return (
    <section>
      <h2 className="section-title">
        {onShowAll ? (
          <button type="button" onClick={onShowAll} className="flex w-full items-center gap-2 text-left">
            <span className="flex-1">{title}</span>
            <NavArrowRight className="h-5 w-5 text-quiet" aria-hidden />
          </button>
        ) : (
          title
        )}
      </h2>
      {children}
    </section>
  )
}

function SongRow({ song }: { song: Song }) {
  const { t } = useTranslation()
  const { chooseDownloadQuality, qualityPrompt } = useDownloadQualityPrompt()
  const {
    ready,
    isSongInLibrary,
    isAlbumInLibrary,
    verifySongPresence,
    verifyAlbumPresence,
  } = useLibraryPresence()
  const touchMode = useTouchMode()
  const matching = useSongJob(song.id || '', true)

  const canDownload = Boolean(song.albumId)
  const albumLookup = song.albumName
    ? { id: song.albumId || '', artistName: song.artistName, name: song.albumName }
    : null
  const alreadyInLibrary =
    isSongInLibrary(song) || (albumLookup ? isAlbumInLibrary(albumLookup) : false)

  return (
    <div className="group relative flex min-h-[60px] items-center gap-3 rounded-[10px] md:rounded-[7px] py-2 pl-2 pr-1 transition-colors hover:bg-[var(--hover)]">
      <div className="plate relative h-10 w-10 shrink-0 overflow-hidden rounded-cover">
        {song.albumId ? (
          <Link to={`/album/${song.albumId}`}>
            {song.artworkTemplate && (
              <img src={artworkUrl(song.artworkTemplate, 100) || undefined} alt="" className="h-full w-full object-cover" />
            )}
          </Link>
        ) : (
          song.artworkTemplate && (
            <img src={artworkUrl(song.artworkTemplate, 100) || undefined} alt="" className="h-full w-full object-cover" />
          )
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-base leading-[21px]">
          {song.albumId ? (
            <Link to={`/album/${song.albumId}`} className="hover:text-white transition-colors">{song.name}</Link>
          ) : (
            song.name
          )}
        </div>
        <div className="truncate text-[13px] text-quiet">
          <ResolvedMediaLink
            kind="artist"
            artistId={song.artistId}
            artistName={song.artistName}
            className="hover:text-white transition-colors"
          >
            {song.artistName}
          </ResolvedMediaLink>
          {song.albumName ? (
            <>
              {' · '}
              <ResolvedMediaLink
                kind="album"
                artistName={song.artistName}
                artistId={song.artistId}
                albumId={song.albumId}
                albumName={song.albumName}
                className="hover:text-white transition-colors"
              >
                {stripYear(song.albumName)}
              </ResolvedMediaLink>
            </>
          ) : null}
        </div>
      </div>
      {canDownload && (
        <div className="shrink-0 pr-1 flex items-center justify-center">
          <DownloadButton
            size="sm"
            job={matching}
            onStart={async () => {
              if (!song.albumId) return false
              if (!ready) {
                if (await verifySongPresence(song)) return false
                if (albumLookup && (await verifyAlbumPresence(albumLookup))) return false
              }
              try {
                const quality = await chooseDownloadQuality()
                if (quality === false) return false
                await api.enqueueSong(song.id, song.albumId, undefined, quality)
                return true
              } catch (err: any) {
                if (/already in library/i.test(String(err?.message || ''))) {
                  await verifySongPresence(song)
                  if (albumLookup) await verifyAlbumPresence(albumLookup)
                  return false
                }
                throw err
              }
            }}
            ariaLabel={t('search.downloadAriaLabel', { name: song.name })}
            blocked={alreadyInLibrary}
            className={cx(
              touchMode
                ? 'opacity-100'
                : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 md:pointer-events-none md:group-hover:pointer-events-auto md:focus-within:pointer-events-auto transition-opacity duration-200',
            )}
          />
          {qualityPrompt}
        </div>
      )}
    </div>
  )
}
