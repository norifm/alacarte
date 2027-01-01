// Shared dynamic import loaders so React.lazy and link-hover prefetching hit
// the exact same chunk and never trigger duplicate requests.
export const routeLoaders = {
  queue: () => import('../pages/Queue'),
  search: () => import('../pages/Search'),
  library: () => import('../pages/Library'),
  album: () => import('../pages/Album'),
  artist: () => import('../pages/Artist'),
  playlist: () => import('../pages/Playlist'),
  browse: () => import('../pages/Browse'),
  status: () => import('../pages/Status'),
  settings: () => import('../pages/Settings'),
  following: () => import('../pages/Following'),
  imports: () => import('../pages/Imports'),
  cloudLibrary: () => import('../pages/CloudLibrary'),
} as const

const prefetched = new Set<keyof typeof routeLoaders>()

function warm(key: keyof typeof routeLoaders) {
  if (prefetched.has(key)) return
  prefetched.add(key)
  void routeLoaders[key]().catch(() => {
    prefetched.delete(key)
  })
}

export function prefetchRoute(pathname: string) {
  if (pathname.startsWith('/queue')) return warm('queue')
  if (pathname.startsWith('/library')) return warm('library')
  if (pathname.startsWith('/cloud-library')) return warm('cloudLibrary')
  if (pathname.startsWith('/following')) return warm('following')
  if (pathname.startsWith('/imports')) return warm('imports')
  if (pathname.startsWith('/settings')) return warm('settings')
  if (pathname.startsWith('/status')) return warm('status')
  if (pathname.startsWith('/search')) return warm('search')
  if (pathname.startsWith('/album/')) return warm('album')
  if (pathname.startsWith('/artist/')) return warm('artist')
  if (pathname.startsWith('/playlist/')) return warm('playlist')
  if (pathname.startsWith('/curator/') || pathname.startsWith('/label/')) return warm('browse')
}
