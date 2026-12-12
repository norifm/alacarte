import { useEffect } from 'react'

import { artworkUrl } from '../api/client'
import { coverEdge, setCoverTint } from '../lib/seasons'
import { useLook } from './useSeasons'

const SIDE = 32

// As in nori's album header, the paper takes the cover's hue and keeps the appearance's brightness.
export function useCoverTint(template?: string | null) {
  const look = useLook()
  const src = look.appearance === 'midnight' ? null : artworkUrl(template, SIDE)

  useEffect(() => {
    if (!src) return
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = SIDE
      const g = canvas.getContext('2d')
      if (!g) return
      g.drawImage(img, 0, 0, SIDE, SIDE)
      try {
        setCoverTint(coverEdge(g.getImageData(0, 0, SIDE, SIDE).data, SIDE))
      } catch {
        // A cover that cannot be read leaves the season's paper in place.
      }
    }
    img.src = src
    return () => {
      img.onload = null
      setCoverTint(null)
    }
  }, [src])
}
