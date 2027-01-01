import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  MusicNote,
  NavArrowRight,
  Search as SearchIcon,
  User,
  Xmark as X,
} from 'iconoir-react'

import { api, artworkUrl, type Album, type Artist, type Song, type Playlist } from '../api/client'
import { AlbumCard } from '../components/AlbumCard'
import { PlaylistCard } from '../components/PlaylistCard'
import { Badge } from '../components/Badge'
import { CategoryChip, CategoryRow } from '../components/CategoryChip'
import { Empty } from '../components/Empty'
import { ListRow, RowArt } from '../components/ListRow'
import { PageTitle } from '../components/PageTitle'
import { DownloadButton } from '../components/DownloadButton'
import { ResolvedMediaLink } from '../components/ResolvedMediaLink'
import { Sketch } from '../components/Sketch'
import { SortButton } from '../components/SortButton'
import { StaggeredList, StaggeredItem } from '../components/StaggeredList'
import { useDownloadQualityPrompt } from '../hooks/useDownloadQualityPrompt'
import { useLibraryPresence } from '../hooks/useLibraryPresence'
import { useSongJob } from '../hooks/useQueue'
import { useSort } from '../hooks/useSort'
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
  // The words the results are the answer to.
  const [answered, setAnswered] = useState(() => (getCachedSearch(urlQ.trim()) ? urlQ.trim() : ''))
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
      setAnswered(trimmed)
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
        setAnswered(trimmed)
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

  const found = ALL_CATS.filter((c) => results[c].length > 0)
  const nothing = Boolean(trimmed) && !loading && !error && answered === trimmed && found.length === 0

  return (
    <div className="list-page">
      {/* On a wide window the field in the bar names the page. */}
      <PageTitle className="md:sr-only">{t('nav.search')}</PageTitle>
      <label className="field find-field md:!hidden">
        <SearchIcon />
        <input
          ref={inputRef}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('search.searchPlaceholder')}
          aria-label={t('nav.search')}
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
            <X />
          </button>
        )}
      </label>
      <div className={cx('busy-line max-md:mt-2', loading && 'on')} />

      {error && (
        <div className="mt-4">
          <Badge variant="bad">{error}</Badge>
        </div>
      )}

      {!trimmed && <Empty icon={SearchIcon} title={t('nav.search')} body={t('search.emptyStateHint')} />}
      {nothing && (
        <Empty icon={SearchIcon} title={t('search.nothingFound')} body={t('search.nothingFoundFor', { query: trimmed })} />
      )}
      {trimmed && loading && found.length === 0 && (
        <div className="mt-6">
          <Sketch kind="grid" />
        </div>
      )}

      {trimmed && found.length > 0 && (
        <>
          <div className="mb-1 mt-2.5 md:mt-2">
            <CategoryRow label={t('search.filterResultsAriaLabel')}>
              <CategoryChip label={t('search.showAll')} active={allCatsSelected} onClick={selectAllCats} />
              {ALL_CATS.filter((c) => found.includes(c) || (!allCatsSelected && catSet.has(c))).map((c) => (
                <CategoryChip key={c} label={t(`search.${c}`)} active={!allCatsSelected && catSet.has(c)} onClick={() => toggleCat(c)} count={results[c].length} />
              ))}
            </CategoryRow>
          </div>
          {sortable && (
            <div className="list-bar">
              <SortButton value={sort} options={sortOptions} onChange={setSort} />
            </div>
          )}

          {catSet.has('albums') && (
            <Section title={t('search.albums')} alone={cats.length === 1} empty={results.albums.length === 0}>
              <StaggeredList className="card-grid">
                {sorted.albums.map((a) => (
                  <StaggeredItem key={a.id}>
                    <AlbumCard album={a} />
                  </StaggeredItem>
                ))}
              </StaggeredList>
            </Section>
          )}

          {catSet.has('artists') && (
            <Section title={t('search.artists')} alone={cats.length === 1} empty={results.artists.length === 0}>
              <StaggeredList className="card-grid">
                {results.artists.map((a) => (
                  <StaggeredItem key={a.id}>
                    <ArtistCard artist={a} />
                  </StaggeredItem>
                ))}
              </StaggeredList>
            </Section>
          )}

          {catSet.has('songs') && (
            <Section
              title={t('search.songs')} alone={cats.length === 1}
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
            <Section title={t('search.playlists')} alone={cats.length === 1} empty={results.playlists.length === 0}>
              <StaggeredList className="card-grid">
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

function Section({ title, alone, children, empty, onShowAll }: { title: string; alone: boolean; empty?: boolean; onShowAll?: () => void; children: React.ReactNode }) {
  if (empty) return null
  // The tab names the only kind there is.
  if (alone) return <div>{children}</div>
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

// An artist as nori's card: a round picture, the name under its middle.
function ArtistCard({ artist }: { artist: Artist }) {
  const src = artworkUrl(artist.artworkTemplate, 300)
  return (
    <Link to={`/artist/${artist.id}`} className="block text-center">
      <span className="plate grid aspect-square w-full place-items-center overflow-hidden rounded-full [&>svg]:h-[34%] [&>svg]:w-[34%]">
        {src ? <img src={src} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <User />}
      </span>
      <span className="mt-[7px] line-clamp-2 text-sm leading-[19px] md:mt-2 md:font-medium md:leading-[18px]">{artist.name}</span>
    </Link>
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
  const matching = useSongJob(song.id || '', true)

  const canDownload = Boolean(song.albumId)
  const albumLookup = song.albumName
    ? { id: song.albumId || '', artistName: song.artistName, name: song.albumName }
    : null
  const alreadyInLibrary =
    isSongInLibrary(song) || (albumLookup ? isAlbumInLibrary(albumLookup) : false)

  return (
    <>
      <ListRow
        art={
          <RowArt
            artwork={song.artworkTemplate}
            to={song.albumId && `/album/${song.albumId}`}
            fallback={<MusicNote />}
          />
        }
        title={song.albumId ? <Link to={`/album/${song.albumId}`}>{song.name}</Link> : song.name}
        by={
          <ResolvedMediaLink kind="artist" artistId={song.artistId} artistName={song.artistName}>
            {song.artistName}
          </ResolvedMediaLink>
        }
        more={
          song.albumName && (
            <ResolvedMediaLink
              kind="album"
              artistName={song.artistName}
              artistId={song.artistId}
              albumId={song.albumId}
              albumName={song.albumName}
            >
              {stripYear(song.albumName)}
            </ResolvedMediaLink>
          )
        }
        end={
          canDownload && (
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
              className="row-tool"
            />
          )
        }
      />
      {qualityPrompt}
    </>
  )
}
