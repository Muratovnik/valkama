import { execFileSync } from 'node:child_process'

import { python, serverStore, storeEnvironment } from './serverStore.ts'

export const store = serverStore() ?? ''
if (!store) throw new Error('VALKAMA_BROWSER_STORE names no store: this runs on the real server')

/** Run the CLI with the same isolated registry and database as the test server. */
export function valkama(...args: string[]) {
  execFileSync(python, ['../valkama.py', ...args], {
    env: { ...process.env, ...storeEnvironment(store) },
    stdio: 'pipe',
  })
}
