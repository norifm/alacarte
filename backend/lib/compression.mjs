import zlib from 'node:zlib'

const MIN_BYTES = 1024
const COMPRESSIBLE_RE =
  /^(?:text\/(?!event-stream\b)|application\/(?:json|javascript|manifest\+json|xml|x-javascript)\b|image\/svg\+xml\b|font\/(?:ttf|otf)\b|application\/(?:font-sfnt|x-font-ttf)\b)/i

export function pickEncoding(acceptHeader) {
  const raw = String(acceptHeader || '')
  if (!raw) return null
  let brQ = 0
  let gzipQ = 0
  for (const part of raw.split(',')) {
    const [encRaw, ...params] = part.trim().toLowerCase().split(';')
    if (!encRaw) continue
    let q = 1
    for (const p of params) {
      const m = /^q=([0-9.]+)$/.exec(p.trim())
      if (m) q = Number(m[1])
    }
    if (!Number.isFinite(q) || q <= 0) continue
    if (encRaw === 'br') brQ = Math.max(brQ, q)
    else if (encRaw === 'gzip') gzipQ = Math.max(gzipQ, q)
  }
  if (brQ > 0 && brQ >= gzipQ) return 'br'
  if (gzipQ > 0) return 'gzip'
  if (brQ > 0) return 'br'
  return null
}

function isCompressible(res) {
  const status = res.statusCode
  // 206: Content-Range counts bytes of the uncompressed file.
  if (status < 200 || status === 204 || status === 206 || status === 304) return false
  if (res.getHeader('Content-Encoding')) return false
  const cc = String(res.getHeader('Cache-Control') || '')
  if (/\bno-transform\b/i.test(cc)) return false
  const ct = String(res.getHeader('Content-Type') || '')
  return COMPRESSIBLE_RE.test(ct)
}

function createCompressor(encoding) {
  if (encoding === 'br') {
    return zlib.createBrotliCompress({
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
    })
  }
  return zlib.createGzip({ level: 4 })
}

// Lightweight gzip/brotli response compression using Node's built-in zlib.
// Skips SSE streams, small payloads (< 1 KB), and already-compressed assets.
export function compressionMiddleware() {
  return (req, res, next) => {
    if (req.method === 'HEAD') return next()
    const encoding = pickEncoding(req.headers['accept-encoding'])
    if (!encoding) return next()

    const origWrite = res.write.bind(res)
    const origEnd = res.end.bind(res)
    const origOn = res.on.bind(res)

    let decided = false
    let stream = null
    let ended = false

    const startDecision = (firstChunk, firstEncoding, isEnd) => {
      decided = true
      if (!isCompressible(res)) return false

      res.vary('Accept-Encoding')

      const headerLen = Number(res.getHeader('Content-Length'))
      if (Number.isFinite(headerLen) && headerLen < MIN_BYTES) return false
      if (isEnd && !Number.isFinite(headerLen)) {
        const len = firstChunk
          ? Buffer.isBuffer(firstChunk)
            ? firstChunk.length
            : Buffer.byteLength(String(firstChunk), firstEncoding || 'utf8')
          : 0
        if (len < MIN_BYTES) return false
      }

      res.removeHeader('Content-Length')
      res.setHeader('Content-Encoding', encoding)
      stream = createCompressor(encoding)
      stream.on('data', (chunk) => {
        if (!origWrite(chunk)) stream.pause()
      })
      origOn('drain', () => {
        if (!res.writableNeedDrain) stream.resume()
      })
      // Whoever pipes into the response waits for its 'drain' when a write
      // returns false, and that write went to the compressor.
      stream.on('drain', () => res.emit('drain'))
      origOn('close', () => stream.destroy())
      stream.on('end', () => {
        if (!ended) {
          ended = true
          origEnd()
        }
      })
      // Ending normally would make a cut-off body look complete.
      stream.on('error', () => res.destroy())
      return true
    }

    res.write = (chunk, enc, cb) => {
      if (!decided) startDecision(chunk, typeof enc === 'string' ? enc : undefined, false)
      if (!stream) return origWrite(chunk, enc, cb)
      return stream.write(chunk, enc, cb)
    }

    res.end = (chunk, enc, cb) => {
      if (typeof chunk === 'function') {
        cb = chunk
        chunk = undefined
        enc = undefined
      } else if (typeof enc === 'function') {
        cb = enc
        enc = undefined
      }
      if (!decided) startDecision(chunk, typeof enc === 'string' ? enc : undefined, true)
      if (!stream) return origEnd(chunk, enc, cb)
      if (cb) res.once('finish', cb)
      if (chunk !== undefined) stream.end(chunk, enc)
      else stream.end()
      return res
    }

    next()
  }
}
