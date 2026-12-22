type RouteState = Readonly<Record<string, string | number | boolean>>

/**
 * The part of a page's address that means the same in another space or project. What names a
 * thing of the scope being left — a label, a filter's value, a panel over one row — stays behind.
 */
export function stateAcrossScopes(...keys: readonly string[]) {
  return (state: RouteState = {}): RouteState =>
    Object.fromEntries(Object.entries(state).filter(([key]) => keys.includes(key)))
}

/** Ordinary card navigation keeps the report filters and leaves an exact event address behind. */
export function stateForEntity({ state }: { state?: RouteState }) {
  if (state?.history_event === undefined) return state
  const next = { ...state }
  delete next.history_event
  return next
}
