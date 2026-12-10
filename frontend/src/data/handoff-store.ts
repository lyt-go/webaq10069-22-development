/**
 * 交班复查台账的本地持久化。
 * 与业务记录分开存键，并通过 storage 事件把其它标签页的写入同步进内存缓存，
 * 让一个标签页能读到另一个标签页刚登记的受理 / 交班 / 接收。
 */

const KEY_PREFIX = 'chunk-station:handoff'

export function ledgerKey(name: string): string {
  return `${KEY_PREFIX}:${name}`
}

const caches = new Map<string, unknown>()
const listeners = new Map<string, Set<() => void>>()

function storageAvailable(): boolean {
  return typeof window !== 'undefined' && !!window.localStorage
}

function readKey<T>(key: string, fallback: T): T {
  if (caches.has(key)) return caches.get(key) as T
  let value = fallback
  if (storageAvailable()) {
    const raw = window.localStorage.getItem(key)
    if (raw) {
      try {
        value = JSON.parse(raw) as T
      } catch {
        value = fallback
      }
    } else {
      window.localStorage.setItem(key, JSON.stringify(fallback))
    }
  }
  caches.set(key, value)
  return value
}

if (storageAvailable()) {
  window.addEventListener('storage', (event) => {
    if (!event.key || !event.key.startsWith(KEY_PREFIX) || event.newValue === null) return
    try {
      caches.set(event.key, JSON.parse(event.newValue))
    } catch {
      return
    }
    const set = listeners.get(event.key)
    if (set) for (const fn of set) fn()
  })
}

export function loadLedger<T>(name: string, fallback: T): T {
  return readKey(ledgerKey(name), fallback)
}

export function saveLedger<T>(name: string, value: T): void {
  const key = ledgerKey(name)
  caches.set(key, value)
  if (storageAvailable()) {
    window.localStorage.setItem(key, JSON.stringify(value))
  }
}

export function subscribeLedger(name: string, fn: () => void): () => void {
  const key = ledgerKey(name)
  let set = listeners.get(key)
  if (!set) {
    set = new Set()
    listeners.set(key, set)
  }
  set.add(fn)
  return () => set!.delete(fn)
}

export function resetAllHandoffLedgers(): void {
  for (const name of ['visits', 'handoffs', 'reviews', 'receptions', 'downloads', 'counters']) {
    saveLedger(name, name === 'counters' ? { id: 0, token: 0, handoff: 0, review: 0, reception: 0, download: 0 } : [])
  }
}
