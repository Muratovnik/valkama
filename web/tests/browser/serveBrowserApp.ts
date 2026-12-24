import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { preview } from 'vite'

import { spawnInherited } from '../heavyLock.ts'
import { appPort, bundleReceipt } from './browserRun.ts'
import { prepareBrowserApp } from './prepareBrowserApp.ts'

const web = fileURLToPath(new URL('../..', import.meta.url))

/**
 * Serves the app this run prepared on the app port: by Vite's preview, or by the command the
 * arguments give, in which `{dist}` stands for the bundle's directory.
 */
if (import.meta.main) {
  const directory = await prepareBrowserApp()
  const receipt = join(web, bundleReceipt)
  mkdirSync(dirname(receipt), { recursive: true })
  writeFileSync(receipt, `${basename(directory)}\n`)
  const command = process.argv.slice(2)
  if (command.length > 0)
    process.exit(
      await spawnInherited(
        command.map((word) => (word === '{dist}' ? directory : word)),
        { cwd: web, env: process.env },
      ),
    )
  const server = await preview({
    root: web,
    configFile: join(web, 'tests/browser/vite.config.ts'),
    build: { outDir: directory },
    preview: { host: '127.0.0.1', port: appPort, strictPort: true },
  })
  server.printUrls()
}
