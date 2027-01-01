import { decodeEntities } from './ttmlLrc.mjs'

// Apple's descriptions come as html ("<b>PRIMA</b>, out now<br>"), we show words.
export function plainText(html) {
  return decodeEntities(
    String(html || '')
      .replace(/<(?:br|\/?(?:p|div|li|ul|ol))\b[^>]*>/gi, ' ')
      .replace(/<\/?[a-z][^>]*>/gi, ''),
  )
    .replace(/\s+/g, ' ')
    .trim()
}
