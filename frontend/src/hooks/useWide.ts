import { useSyncExternalStore } from 'react'

const query = typeof matchMedia === 'function' ? matchMedia('(min-width: 768px)') : null

const subscribe = (changed: () => void) => {
  query?.addEventListener('change', changed)
  return () => query?.removeEventListener('change', changed)
}

/** A wide window, laid out as the desktop's; a phone's is narrower. */
export const useWide = () => useSyncExternalStore(subscribe, () => query?.matches ?? true)
