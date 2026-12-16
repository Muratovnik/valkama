export const orderStorage = {
  writeDefaults: false,
  onError() {
    // The order still works for the life of the page without browser storage.
  },
}

export function listOrder<T extends string>(keys: readonly T[], saved: unknown) {
  const prior = Array.isArray(saved)
    ? [...new Set(saved.filter((item): item is string => typeof item === 'string'))]
    : []
  const pending = new Map<string, number>(keys.map((key, index) => [key, index]))
  const available = pending.size === keys.length
  const indices: number[] = []
  if (available) {
    for (const id of prior) {
      const index = pending.get(id)
      if (index !== undefined) {
        indices.push(index)
        pending.delete(id)
      }
    }
    indices.push(...pending.values())
  } else indices.push(...keys.keys())
  return {
    indices,
    order: indices.map((index) => keys[index]),
    available,
    hasOrder: prior.length > 0,
    merge: (moved: T[]) => mergeOrder(prior, moved),
  }
}

export function mergeOrder<T extends string>(prior: readonly T[], moved: readonly T[]) {
  const visible = new Set(moved)
  let cursor = 0
  const merged = prior.map((id) => (visible.has(id) ? moved[cursor++] : id))
  return [...merged, ...moved.slice(cursor)]
}
