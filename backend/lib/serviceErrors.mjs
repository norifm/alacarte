// Tells an outage of something every download needs apart from a problem with
// one song. Songs that are unreleased, removed or not offered in a storefront
// match nothing here.

const WRAPPER_CODES = new Set(['WRAPPER_DOWN', 'WRAPPER_STALL', 'DOWNLOAD_FATAL'])

const WRAPPER_FAILURE_PATTERNS = [
  // connecting to the decrypt port; CDN errors start with 'Get "https://…'
  /Failed to run v\d+: dial tcp/i,
  /Failed to run v\d+: decryptFragment.*(EOF|connection reset|broken pipe|timeout)/i,
  /invalid CKC|failed to get CKC/i,
]

const APPLE_FAILURE_PATTERNS = [
  /Apple API (401|429|5\d\d)\b/,
  /dial tcp|no such host|TLS handshake|network is unreachable|connection (refused|reset)|i\/o timeout/i,
  /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/,
]

export function isWrapperFailure(output) {
  return WRAPPER_FAILURE_PATTERNS.some((re) => re.test(output || ''))
}

// 'wrapper', 'apple' or null when the error is about the song itself.
export function failedServiceOf(err) {
  const message = String(err?.message || '')
  if (WRAPPER_CODES.has(err?.code) || isWrapperFailure(message)) return 'wrapper'
  if (err?.name === 'TimeoutError' || APPLE_FAILURE_PATTERNS.some((re) => re.test(message))) return 'apple'
  return null
}
