import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { preview } from 'vite'

import { appPort, bundleReceipt } from './browserRun.ts'
import { prepareBrowserApp } from './prepareBrowserApp.ts'

const web = fileURLToPath(new URL('../..', import.meta.url))

if (import.meta.main) {
  const directory = await prepareBrowserApp()
  const receipt = join(web, bundleReceipt)
  mkdirSync(dirname(receipt), { recursive: true })
  writeFileSync(receipt, `${basename(directory)}\n`)
  const server = await preview({
    root: web,
    configFile: join(web, 'tests/browser/vite.config.ts'),
    build: { outDir: directory },
    preview: { host: '127.0.0.1', port: appPort, strictPort: true },
  })
  server.printUrls()
}
