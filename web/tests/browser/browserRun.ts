/**
 * Each browser run writes its own results in the ignored `test-results/` directory
 * for its harness port. Parallel runs can read the same immutable bundle.
 */

import { settleHarnessPort } from './browserPorts.ts'

/**
 * The harness port VALKAMA_BROWSER_PORT names, or a free one a run without it picks when its
 * configuration loads; the built app takes the next one.
 */
export const harnessPort = await settleHarnessPort(process.env)

/** The port the built app is served on. */
export const appPort = harnessPort + 1

/** The app server names the bundle it verified for this run here. */
export const bundleReceipt = `test-results/${harnessPort}/app.txt`

/** The variable naming the bundle directory this run verified, set once the check passed. */
export const bundleVariable = 'VALKAMA_BROWSER_BUNDLE'

/**
 * The traces, screenshots and attachments of this run. Playwright empties this directory
 * when a run starts; a shared one let a run delete the traces of another still going.
 */
export const runResults = `test-results/${harnessPort}/results`

/**
 * What the tests of the newest runs wrote and attached and what is left of the failed ones, one
 * directory per run, kept past the next run as `results` is not (`keptShots.ts`).
 */
export const runShots = `test-results/${harnessPort}/shots`

/** The `index.html` this run selected and when it verified the bundle. */
export interface PreparedIndex {
  html: string
  writtenAt: number
}

/** What the real server writes the digest of its files over in the page it answers. */
const digestMark = '__VALKAMA_STATIC_SHA256__'

/** The page as it was built: the digest the real server wrote in it taken back out. */
function withoutDigest(served: string, built: string): string {
  const at = built.indexOf(digestMark)
  return at < 0 || !/^[0-9a-f]{64}/.test(served.slice(at))
    ? served
    : served.slice(0, at) + digestMark + served.slice(at + 64)
}

/**
 * Why the app port does not serve the bundle this run verified, or null when it does.
 * The receipt must be fresh even when the bundle itself is reused by content.
 */
export function staleAppReason(
  served: string,
  prepared: PreparedIndex,
  runStartedAt: number,
): string | null {
  if (prepared.writtenAt < runStartedAt)
    return `${bundleReceipt} was written before this run started: the bundle was not verified`
  if (withoutDigest(served, prepared.html) !== prepared.html)
    return `port ${appPort} serves a different index.html from the bundle in ${bundleReceipt}`
  return null
}
