import { useEffect, useState } from 'react'

import { api, type HealthReport } from '../api/client'

type HealthSnapshot = {
  health: HealthReport | null
  loading: boolean
  error: string | null
}

type Subscriber = {
  intervalMs: number
  onChange: (snap: HealthSnapshot) => void
}

// Single shared visibility-aware health poller so App + StatusPage don't run
// duplicate /api/health intervals and background tabs stay idle.
let snapshot: HealthSnapshot = { health: null, loading: true, error: null }
const subscribers = new Set<Subscriber>()
let timer: ReturnType<typeof setInterval> | null = null
let activeIntervalMs = 0
let inFlight: Promise<void> | null = null
let visibilityBound = false

function notify() {
  for (const sub of subscribers) sub.onChange(snapshot)
}

function poll() {
  if (inFlight) return inFlight
  inFlight = api
    .health()
    .then((r) => {
      snapshot = { health: r, loading: false, error: null }
      notify()
    })
    .catch((err: any) => {
      snapshot = { ...snapshot, loading: false, error: err?.message || 'failed' }
      notify()
    })
    .finally(() => {
      inFlight = null
    })
  return inFlight
}

function desiredIntervalMs() {
  let min = Infinity
  for (const sub of subscribers) {
    if (sub.intervalMs < min) min = sub.intervalMs
  }
  return Number.isFinite(min) ? min : 0
}

function syncTimer() {
  const nextMs = document.visibilityState === 'hidden' ? 0 : desiredIntervalMs()
  if (nextMs === activeIntervalMs && (nextMs === 0 || timer !== null)) return
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  activeIntervalMs = nextMs
  if (nextMs > 0) {
    timer = setInterval(() => {
      void poll()
    }, nextMs)
  }
}

function handleVisibility() {
  syncTimer()
  if (document.visibilityState === 'visible' && subscribers.size > 0) {
    void poll()
  }
}

export function useHealth(intervalMs = 15000) {
  const [state, setState] = useState<HealthSnapshot>(snapshot)

  useEffect(() => {
    const sub: Subscriber = { intervalMs, onChange: setState }
    const wasEmpty = subscribers.size === 0
    subscribers.add(sub)
    if (!visibilityBound) {
      document.addEventListener('visibilitychange', handleVisibility)
      visibilityBound = true
    }
    setState(snapshot)
    if (wasEmpty || snapshot.health === null) {
      void poll()
    }
    syncTimer()
    return () => {
      subscribers.delete(sub)
      syncTimer()
    }
  }, [intervalMs])

  return state
}
