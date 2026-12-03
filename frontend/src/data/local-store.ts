import { SEED_ROWS } from './seed'
import { resolveModuleKey } from './modules'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
const STORAGE_KEY = 'field-patrol:entries'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** 模块键名归一：巡检更正回执的简写/别名在存储层也指向同一集合。 */
function canonicalKey(key: string): string {
  return resolveModuleKey(key)
}

function readStorage(): Record<string, EntryRow[]> {
  const fallback = clone(SEED_ROWS)
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    return { ...fallback, ...parsed }
  } catch {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
}

let cache: Record<string, EntryRow[]> | null = null

export function allRows(): Record<string, EntryRow[]> {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[canonicalKey(key)] ?? []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  const canonical = canonicalKey(key)
  const next = { ...allRows(), [canonical]: rows }
  cache = next
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }
}

export function resetRows(key: string): EntryRow[] {
  const canonical = canonicalKey(key)
  const rows = clone(SEED_ROWS[canonical] ?? [])
  saveRows(canonical, rows)
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}
