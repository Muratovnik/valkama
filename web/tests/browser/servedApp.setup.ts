import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { bundleCache, bundleDirectory } from './browserBundle.ts'
import { appPort, bundleReceipt, staleAppReason } from './browserRun.ts'

/**
 * Refuses the run before its first spec unless the app port serves the bundle this run
 * prepared. The receipt is written after a fresh build or verification of cached bytes.
 */
export default async function servedAppIsThisRunsBuild(): Promise<void> {
  const web = fileURLToPath(new URL('../..', import.meta.url))
  const receipt = join(web, bundleReceipt)
  const [name, written] = await Promise.all([readFile(receipt, 'utf8'), stat(receipt)])
  const directory = bundleDirectory(join(web, bundleCache), name.trim())
  const html = await readFile(join(directory, 'index.html'), 'utf8')
  const response = await fetch(`http://127.0.0.1:${appPort}/`)
  const reason = staleAppReason(
    await response.text(),
    { html, writtenAt: written.mtimeMs },
    performance.timeOrigin,
  )
  if (reason) throw new Error(reason)
}
