import { vi } from 'vitest'

/** A Storage-shaped localStorage whose writes fail but whose reads stay real. */
export function stubLocalStorageWriteRefusal() {
  const backing = localStorage
  const setItem = vi.fn<Storage['setItem']>(() => {
    throw new Error('quota')
  })
  const storage: Storage = {
    clear: () => backing.clear(),
    getItem: (key) => backing.getItem(key),
    key: (index) => backing.key(index),
    get length() {
      return backing.length
    },
    removeItem: (key) => backing.removeItem(key),
    setItem,
  }
  vi.stubGlobal('localStorage', storage)
  return setItem
}
