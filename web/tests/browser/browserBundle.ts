import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'

export const bundleCache = 'test-results/browser-bundles'
const bundleName = /^bundle-[a-zA-Z0-9]+$/
/** How Windows refuses to read a file another process replaces at that moment. */
const heldElsewhere = new Set(['EACCES', 'EBUSY', 'EPERM'])

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? ''

/** Hash filenames and bytes, including missing inputs. A link makes reuse unsafe. */
export function treeDigest(paths: string[], context: unknown = null): string | null {
  const hash = createHash('sha256')
  hash.update(JSON.stringify(context))
  function add(path: string, name: string): boolean {
    const file = lstatSync(path, { throwIfNoEntry: false })
    if (!file) {
      hash.update(JSON.stringify([name, null]))
      return true
    }
    if (file.isFile()) {
      const digest = createHash('sha256').update(readFileSync(path)).digest('hex')
      hash.update(JSON.stringify([name, digest]))
      return true
    }
    if (!file.isDirectory()) return false
    hash.update(JSON.stringify([name, 'directory']))
    return readdirSync(path)
      .sort()
      .every((entry) => add(join(path, entry), `${name}/${entry}`))
  }
  return paths.every((path) => add(path, path)) ? hash.digest('hex') : null
}

/** What a bundle holds, whatever directory it stands in: each file's SHA-256, and one of them all. */
export interface BundleContent {
  digest: string
  files: Record<string, string>
}

export function bundleContent(directory: string): BundleContent {
  const files = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry): [string, string] => {
      const path = join(entry.parentPath, entry.name)
      const digest = createHash('sha256').update(readFileSync(path)).digest('hex')
      return [relative(directory, path).replaceAll('\\', '/'), digest]
    })
    .toSorted(([left], [right]) => Number(left > right) - Number(left < right))
  const digest = createHash('sha256').update(JSON.stringify(files)).digest('hex')
  return { digest, files: Object.fromEntries(files) }
}

export function bundleDirectory(cache: string, name: string): string {
  if (!bundleName.test(name)) throw new Error('Invalid browser bundle directory')
  return join(cache, name)
}

function reusableBundle(cache: string, pointer: string): string | null {
  try {
    const [name, digest] = readFileSync(pointer, 'utf8').trimEnd().split('\n')
    if (!name || !digest || !bundleName.test(name)) return null
    const directory = bundleDirectory(cache, name)
    return existsSync(join(directory, 'index.html')) && treeDigest([directory]) === digest
      ? directory
      : null
  } catch (error) {
    if (codeOf(error) === 'ENOENT' || heldElsewhere.has(codeOf(error))) return null
    throw error
  }
}

/** Name a finished bundle as the one the next run of the same inputs starts from. */
function publish(directory: string, pointer: string): void {
  const digest = treeDigest([directory])
  if (!digest) return
  const temporary = `${directory}.txt`
  writeFileSync(temporary, `${basename(directory)}\n${digest}\n`, { flag: 'wx' })
  try {
    renameSync(temporary, pointer)
  } catch (error) {
    // Runs that start together build the same inputs, and Windows refuses to replace the
    // pointer another one left while a third reads it. This build is whole all the same.
    if (!existsSync(pointer)) throw error
    rmSync(temporary, { force: true })
  }
}

export async function browserBundle(
  web: string,
  inputs: () => string | null,
  build: (directory: string) => Promise<unknown>,
): Promise<{ directory: string; reused: boolean }> {
  const cache = join(realpathSync(web), bundleCache)
  for (const directory of [dirname(cache), cache]) {
    if (existsSync(directory) && realpathSync(directory) !== directory) {
      throw new Error('Browser bundle cache must stay within the web checkout')
    }
    mkdirSync(directory, { recursive: true })
  }

  const key = inputs()
  const pointer = key ? join(cache, `${key}.txt`) : null
  const reusable = pointer && reusableBundle(cache, pointer)
  if (reusable) {
    if (inputs() !== key) throw new Error('Browser build inputs changed during cache verification')
    return { directory: reusable, reused: true }
  }

  // Preview may already be reading another bundle. Never rebuild or replace a directory it serves.
  const directory = mkdtempSync(join(cache, 'bundle-'))
  await build(directory)
  if (key !== null && inputs() !== key)
    throw new Error('Browser build inputs changed during the build')
  if (!existsSync(join(directory, 'index.html')))
    throw new Error('Browser build did not produce index.html')
  if (pointer) publish(directory, pointer)
  return { directory, reused: false }
}
