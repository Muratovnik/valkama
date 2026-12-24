import { vi } from 'vitest'

// `vi.waitFor` gives up after a second by the clock, which a machine shared with other heavy runs
// spends on a graph's layout alone. A wait that ends early costs nothing, so the limit only has to
// stay under the test's own, where the assertion that never held is still the failure named.
const WAIT_LIMIT_MS = 10_000

const waitFor = vi.waitFor
vi.waitFor = (callback, options) =>
  waitFor(callback, typeof options === 'number' ? options : { timeout: WAIT_LIMIT_MS, ...options })
