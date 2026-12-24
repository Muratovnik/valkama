/** What a test takes to open its page, set up and check, whatever it sweeps: Playwright's own limit. */
const REST_MS = 30_000

/**
 * What a page opened anew and a state measured on an open page may take: over three times the mean
 * in the slowest recorded run beside other heavy work, 1.5 s for a page of the app and 0.3 s.
 */
const LOAD_MS = 5000
const STATE_MS = 1000

/**
 * The time a test that sweeps widths, ages or states has: its share for each page it opens and
 * each state it measures. One limit for any amount of work fails a long sweep on a busy machine,
 * at whichever step the time ran out. A step that hangs still ends at Playwright's limit for an
 * action, long before this one.
 */
export const sweepLimit = ({ loads = 0, states = 0 }: { loads?: number; states?: number }) =>
  REST_MS + loads * LOAD_MS + states * STATE_MS
