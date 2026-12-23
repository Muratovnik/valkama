import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, URL } from 'node:url'

import { defineConfig, searchForWorkspaceRoot } from 'vite'

import base from '../../vite.config.ts'
import { harnessPort } from './browserRun.ts'

const web = fileURLToPath(new URL('../..', import.meta.url))

// A worktree's `node_modules` may be a link to the main checkout's, and Vite serves a
// dependency's file from where the link leads, outside the workspace it allows by default:
// the interface font's files were refused there (403), and every harness spec measured text
// in the fallback. The dependencies' real directory is allowed as well; in the main
// checkout it is inside the workspace already, and nothing changes.
const dependencies = realpathSync(fileURLToPath(new URL('../../node_modules', import.meta.url)))

// Browser fixtures own their API responses. An unhandled request must never
// fall through to the owner's running store through the development proxy.
export default defineConfig({
  ...base,
  // Vite lets one dev server of a kind run per cache, and two would rewrite it under each
  // other: two runs in one checkout each need a cache of their own.
  cacheDir: join(web, 'test-results', String(harnessPort), 'vite'),
  server: {
    ...base.server,
    proxy: {},
    fs: { allow: [searchForWorkspaceRoot(web), dependencies] },
  },
  preview: { ...base.preview, proxy: {} },
})
