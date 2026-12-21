import fs from 'node:fs'

import { emitEvent } from './eventBus.mjs'
import {
  buildFailureTail,
  extractWrapperFailureReason,
  formatUnexpectedExitFallback,
  logsIndicateTwoFa,
  redactWrapperOutput,
  TWO_FA_HINT,
} from './wrapperLoginDiagnostics.mjs'

function getSupervisorUrl() {
  const host = process.env.AMDL_WRAPPER_HOST || '127.0.0.1'
  const port = process.env.AMDL_WRAPPER_SUPERVISOR_PORT || 40020
  return `http://${host}:${port}`
}

// The supervisor creates this token on its first start and requires it on
// its control endpoints; it is re-read so a recreated token is picked up.
function supervisorAuthHeaders() {
  const file = process.env.AMDL_SUPERVISOR_TOKEN_FILE
  if (!file) return {}
  try {
    const token = fs.readFileSync(file, 'utf8').trim()
    return token ? { 'X-Supervisor-Token': token } : {}
  } catch (err) {
    console.error(`[wrapper] cannot read the supervisor token (${file}): ${err.code || err.message}`)
    return {}
  }
}

const REACHABILITY_ERROR =
  "The initial Apple transport check failed. Check DNS, firewall, VPN or proxy routing, and Apple's service status before retrying."

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
function validateEmail(e) {
  if (typeof e !== 'string' || e.length < 3 || e.length > 320) return false
  return EMAIL_RE.test(e)
}
function validatePassword(p) {
  return passwordValidationError(p) == null
}

function passwordValidationError(p) {
  if (typeof p !== 'string' || p.length < 1 || p.length > 512) return 'Invalid password'
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(p)) return 'Invalid password'
  return null
}
function validate2faCode(c) {
  return typeof c === 'string' && /^\d{6}$/.test(c.trim())
}

export { validate2faCode }

let active = null
let hardBlockReason = null

function resetActive() {
  active = null
}

export function clearHardBlock() {
  hardBlockReason = null
}

export function getHardBlock() {
  return hardBlockReason
}

function emitStatus(patch) {
  if (!active) return
  active.status = { ...active.status, ...patch, ts: Date.now() }
  emitEvent('wrapper.login', active.status)
}

// Once 2FA starts we are waiting on the user, not on Apple. Cover the
// wrapper's extended code-entry window (4 minutes) with a generous margin.
const TWO_FA_WINDOW_MS = 10 * 60_000

function markTwoFaDetected() {
  if (!active || active.twoFaDetected) return
  active.twoFaDetected = true
  clearTimeout(active.overallTimeout)
  active.overallTimeout = setTimeout(() => {
    if (active && !active.terminated) {
      finalizeFailure('Timed out waiting for the 2FA code')
    }
  }, TWO_FA_WINDOW_MS)
  emitStatus({ phase: '2fa-required', hint: TWO_FA_HINT })
}

export function getLoginStatus() {
  if (!active) return { inProgress: false }
  return {
    inProgress: true,
    status: active.status,
  }
}

export async function isWrapperReachable() {
  return Boolean((await getSupervisorHealth())?.ok)
}

// Supervisor state, including why and when it will restart a wrapper that
// exited on its own. Null when the supervisor cannot be reached.
export async function getSupervisorHealth() {
  try {
    const res = await fetch(`${getSupervisorUrl()}/health`, {
      signal: AbortSignal.timeout(2000),
    })
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

// Asks the supervisor to start the wrapper now rather than after a restart
// backoff (e.g. after another device took the Apple Music stream).
export async function wakeWrapper() {
  try {
    const res = await fetch(`${getSupervisorUrl()}/wake`, {
      method: 'POST',
      headers: supervisorAuthHeaders(),
      signal: AbortSignal.timeout(3000),
    })
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

// Replaces the running wrapper process. The supervisor answers once the old
// one is gone and the new one was started; its ports open a little later.
export async function restartWrapper() {
  try {
    const res = await fetch(`${getSupervisorUrl()}/restart`, {
      method: 'POST',
      headers: supervisorAuthHeaders(),
      signal: AbortSignal.timeout(15_000),
    })
    if (res.ok) return true
    console.error(`[wrapper] restart refused by the supervisor: ${res.status}`)
  } catch (err) {
    console.error(`[wrapper] restart failed: ${err.message}`)
  }
  return false
}

async function checkAppleReachability() {
  try {
    const res = await fetch('https://buy.itunes.apple.com/', {
      method: 'HEAD',
      signal: AbortSignal.timeout(5000),
    })
    return res.status < 500
  } catch {
    return false
  }
}

export function startWrapperLogin({ email, password }) {
  if (active) {
    return Promise.reject(new Error('A sign-in is already in progress'))
  }
  if (hardBlockReason) {
    return Promise.reject(
      new Error(
        `${hardBlockReason} Retrying now will only deepen the lockout. Reset the password at iforgot.apple.com, sign in once on a real Apple device, then clear and re-enter credentials here.`,
      ),
    )
  }
  if (!validateEmail(email)) {
    return Promise.reject(new Error('Invalid email format'))
  }
  if (!validatePassword(password)) {
    return Promise.reject(new Error(passwordValidationError(password) || 'Invalid password'))
  }

  active = {
    email,
    password,
    collected: '',
    twoFaDetected: false,
    twoFaSubmitted: false,
    status: { phase: 'preparing' },
    promise: null,
    resolve: null,
    reject: null,
    abortController: new AbortController(),
    terminated: false,
  }

  const promise = new Promise((resolve, reject) => {
    active.resolve = resolve
    active.reject = reject
  })
  active.promise = promise

  runLoginFlow().catch((err) => {
    try {
      finalizeFailure(err.message || String(err))
    } catch {}
  })

  return promise
}

async function runLoginFlow() {
  const current = active
  emitStatus({ phase: 'preparing' })
  emitStatus({ phase: 'checking-network' })
  const reachable = await checkAppleReachability()
  if (!reachable) {
    await finalizeFailure(REACHABILITY_ERROR, current)
    return
  }

  emitStatus({ phase: 'signing-in' })

  if (!current.twoFaDetected) {
    current.overallTimeout = setTimeout(() => {
      if (current && !current.terminated) {
        finalizeFailure('Sign-in timed out', current)
      }
    }, 180_000)
  }

  let res
  try {
    res = await fetch(`${getSupervisorUrl()}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...supervisorAuthHeaders() },
      body: JSON.stringify({ email: current.email, password: current.password }),
      signal: current.abortController.signal,
    })
  } catch (err) {
    if (current && !current.terminated) {
      await finalizeFailure(`Cannot reach wrapper supervisor: ${err.message}`, current)
    }
    return
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    await finalizeFailure(errText || `Wrapper sign-in failed (HTTP ${res.status})`, current)
    return
  }

  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop()
      for (const line of lines) ingestLine(current, line)
      if (current.terminated) return
    }
    if (buffer) ingestLine(current, buffer)
  } catch (err) {
    if (!current.terminated) {
      console.error('[wrapper-login] error reading supervisor stream:', err)
    }
  }

  handleStreamFinished(current)
}

function ingestLine(current, line) {
  if (current.terminated) return
  const redacted = redactWrapperOutput(line + '\n', current.email, current.password)
  current.collected += redacted
  emitEvent('wrapper.login.log', { line: redacted.trim().slice(0, 500) })
  checkCollected(current)
}

function checkCollected(current) {
  const s = current.collected

  if (!current.twoFaDetected && logsIndicateTwoFa(s)) {
    markTwoFaDetected()
  }
}

function handleStreamFinished(current) {
  if (current.terminated) return

  // The wrapper prints its success line just before writing the token files
  // (#46), so the supervisor confirms on the stream once the credentials are
  // really on disk; only then is the sign-in a success.
  if (/account info cached successfully/i.test(current.collected)) {
    if (/no credentials appeared/i.test(current.collected)) {
      finalizeFailure(
        'The wrapper authenticated with Apple but the credentials never appeared on disk. Check the data volume mount and the wrapper container logs.',
        current,
      )
    } else {
      finalizeSuccess(current)
    }
    return
  }

  let reason = extractWrapperFailureReason(current.collected)
  if (!reason) {
    reason = formatUnexpectedExitFallback({
      twoFaDetected: current.twoFaDetected,
      twoFaSubmitted: current.twoFaSubmitted,
    })
  } else if (/disabled|locked/i.test(reason)) {
    hardBlockReason = reason
  }

  finalizeFailure(reason, current)
}

// Aborting the /login request is what stops the sign-in worker: the
// supervisor ties the worker's lifetime to that request.
function finish(target) {
  target.terminated = true
  clearTimeout(target.overallTimeout)
  target.abortController.abort()
  if (active === target) resetActive()
}

function finalizeSuccess(target = active) {
  if (!target || target.terminated) return
  emitStatus({ phase: 'ready' })
  finish(target)
  target.resolve({ ok: true })
}

function finalizeFailure(reason, target = active) {
  if (!target || target.terminated) return
  const tail = buildFailureTail(target.collected || '')
  console.error(
    `[wrapper-login] failed: ${reason}\n--- wrapper output (tail, redacted) ---\n${tail.join('\n')}`,
  )
  emitStatus({ phase: 'failed', error: reason, tail })
  finish(target)
  target.reject(new Error(reason))
}

export async function submit2FA(code) {
  if (!active) throw new Error('No sign-in in progress')
  if (!active.twoFaDetected) {
    throw new Error('No 2FA prompt has been seen for this sign-in')
  }
  if (active.twoFaSubmitted) {
    throw new Error('2FA code already submitted for this sign-in')
  }
  if (!validate2faCode(code)) {
    throw new Error('Code must be exactly 6 digits')
  }
  const current = active
  current.twoFaSubmitted = true
  try {
    const res = await fetch(`${getSupervisorUrl()}/login/2fa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...supervisorAuthHeaders() },
      body: JSON.stringify({ code: code.trim() }),
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw new Error(errText.trim() || `Supervisor rejected 2FA submission (HTTP ${res.status})`)
    }
  } catch (err) {
    current.twoFaSubmitted = false
    throw err
  }
  emitStatus({ phase: 'verifying-2fa' })
  return { ok: true }
}

export function cancelLogin() {
  if (!active) return { ok: true, noop: true }
  finalizeFailure('Cancelled')
  return { ok: true }
}
