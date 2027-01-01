import { getArtist, getRestOfArtistAlbums } from './appleApi.mjs'
import { filterAlbumsByRating } from './contentRatingFilter.mjs'

const mapAlbum = (item, artist) => ({
  id: item.id,
  type: item.type,
  name: item.attributes?.name,
  artistId: artist.id,
  artistName: item.attributes?.artistName || artist.name,
  releaseDate: item.attributes?.releaseDate,
  year: item.attributes?.releaseDate
    ? String(item.attributes.releaseDate).slice(0, 4)
    : null,
  trackCount: item.attributes?.trackCount,
  artworkTemplate: item.attributes?.artwork?.url || null,
  artworkColor: item.attributes?.artwork?.bgColor || null,
  isSingle: item.attributes?.isSingle,
  isCompilation: item.attributes?.isCompilation,
  contentRating: item.attributes?.contentRating,
})

// The most popular releases and the newest ones. `more` is set when Apple has
// others: `offset` is where they start in its list, `popular` how many of the
// albums here come from that list.
export async function loadArtistCatalog({ artistId, storefront, language, explicitFilter }) {
  const raw = await getArtist({ storefront, id: artistId, language })
  const found = raw?.data?.[0]
  if (!found) return null

  const artist = {
    id: found.id,
    name: found.attributes?.name,
    genreNames: found.attributes?.genreNames || [],
    url: found.attributes?.url,
    artworkTemplate: found.attributes?.artwork?.url || null,
    artworkColor: found.attributes?.artwork?.bgColor || null,
  }
  const list = found.relationships?.albums
  const all = (list?.data || []).map((item) => mapAlbum(item, artist))
  const albums = filterAlbumsByRating(all, explicitFilter || 'explicit')
  const popular = new Set(all.slice(0, list?.popularCount))

  return {
    artist,
    albums,
    more: list?.next
      ? { offset: list.popularCount, popular: albums.filter((album) => popular.has(album)).length }
      : null,
  }
}

// Adds the releases `catalog` left out, most popular first. `complete` is false
// when a page failed, `partial` when the result is not the whole discography.
export async function loadWholeArtistCatalog(catalog, { artistId, storefront, language, explicitFilter, from }) {
  const rest = await getRestOfArtistAlbums({ storefront, id: artistId, language, from })
  const byId = new Map()
  for (const album of [
    ...catalog.albums.slice(0, catalog.more.popular),
    ...rest.items.map((item) => mapAlbum(item, catalog.artist)),
    ...catalog.albums.slice(catalog.more.popular),
  ]) {
    if (!byId.has(album.id)) byId.set(album.id, album)
  }
  return {
    complete: rest.complete,
    catalog: {
      artist: catalog.artist,
      albums: filterAlbumsByRating([...byId.values()], explicitFilter || 'explicit'),
      partial: !rest.complete || rest.capped,
    },
  }
}
