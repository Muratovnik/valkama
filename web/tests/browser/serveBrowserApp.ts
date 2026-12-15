import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { build, preview, resolveConfig } from 'vite'

import { browserBundle, treeDigest } from './browserBundle.ts'
import { appPort, bundleReceipt } from './browserRun.ts'

const web = fileURLToPath(new URL('../..', import.meta.url))
const mode = 'production'

if (import.meta.main) {
  const config = await resolveConfig({ root: web, mode }, 'build', mode, mode)
  const installed = join(web, 'node_modules/.package-lock.json')
  const inputs = [
    ...[
      'src',
      'index.html',
      'package.json',
      'package-lock.json',
      'vite.config.ts',
      'tsconfig.json',
      'tsconfig.app.json',
      'tsconfig.node.json',
    ].map((path) => join(web, path)),
    ...config.configFileDependencies.toSorted(),
    ...(config.publicDir ? [config.publicDir] : []),
  ]
  const fingerprint = () => {
    // The local npm tree can differ from the repo lock, particularly through a worktree link.
    const dependencies = existsSync(installed) && treeDigest([installed])
    if (!dependencies) return null
    return treeDigest(inputs, [
      dependencies,
      process.version,
      process.platform,
      process.arch,
      process.env.NODE_ENV,
      Object.entries(config.env).sort(([left], [right]) => left.localeCompare(right)),
    ])
  }
  const prepared = await browserBundle(web, fingerprint, (outDir) =>
    build({ root: web, mode, build: { outDir } }),
  )
  const receipt = join(web, bundleReceipt)
  mkdirSync(dirname(receipt), { recursive: true })
  writeFileSync(receipt, `${basename(prepared.directory)}\n`)
  process.stdout.write(prepared.reused ? 'Reused browser bundle\n' : 'Built browser bundle\n')
  const server = await preview({
    root: web,
    configFile: join(web, 'tests/browser/vite.config.ts'),
    build: { outDir: prepared.directory },
    preview: { host: '127.0.0.1', port: appPort, strictPort: true },
  })
  server.printUrls()
}
