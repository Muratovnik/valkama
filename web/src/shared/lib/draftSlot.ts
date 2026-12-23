/**
 * Texts of this window's drafts under one key of its session storage, by the name of each. What
 * cannot be read is no draft, and storage that refuses a write says so to the caller.
 */
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype'])

export function draftSlot(key: () => string) {
  function read(): Record<string, string> {
    try {
      const source = key() && sessionStorage.getItem(key())
      const data: unknown = source ? JSON.parse(source) : null
      if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
      const entries = Object.entries(data)
      if (entries.every(([name, text]) => !UNSAFE.has(name) && typeof text === 'string'))
        return Object.fromEntries(entries)
    } catch {
      // Never let storage policy or a partial value stop what holds the draft from opening.
    }
    return {}
  }

  function write(value: Record<string, string>): boolean {
    try {
      const storageKey = key()
      if (!storageKey) return false
      if (Object.keys(value).length) sessionStorage.setItem(storageKey, JSON.stringify(value))
      else sessionStorage.removeItem(storageKey)
      return true
    } catch {
      return false
    }
  }

  return { read, write }
}
