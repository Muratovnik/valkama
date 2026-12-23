import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { build, resolveConfig } from 'vite'

import { browserBundle, treeDigest } from './browserBundle.ts'

const web = fileURLToPath(new URL('../..', import.meta.url))
const mode = 'production'

/**
 * The directory of the app built from the sources as they are now: a kept bundle of the same
 * inputs, or a new one. The runner runs this file before it asks the heavy-process gate for
 * room, and the app server calls it again under the lease, where it builds only when the
 * sources changed in between.
 */
export async function prepareBrowserApp(): Promise<string> {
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
  const { directory, reused } = await browserBundle(web, fingerprint, (outDir) =>
    build({ root: web, mode, build: { outDir } }),
  )
  process.stdout.write(reused ? 'Reused browser bundle\n' : 'Built browser bundle\n')
  return directory
}

if (import.meta.main) await prepareBrowserApp()
