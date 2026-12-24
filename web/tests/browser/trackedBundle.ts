import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { bundleContent } from './browserBundle.ts'
import { prepareBrowserApp } from './prepareBrowserApp.ts'

/**
 * Says which files `npm run build` would change in the tracked `web/dist`, and exits with 3 when
 * it would change any: the build of the sources as they are goes into the browser runs' ignored
 * cache, so asking changes no tracked file. `tests/run_record.py run` asks before it records a
 * build, since a build that changes the tree voids the whole record it joins.
 */
const built = bundleContent(await prepareBrowserApp())
const tracked = bundleContent(join(fileURLToPath(new URL('../..', import.meta.url)), 'dist'))
const differing = [...new Set([...Object.keys(built.files), ...Object.keys(tracked.files)])]
  .filter((name) => built.files[name] !== tracked.files[name])
  .toSorted()
if (differing.length > 0) {
  process.stdout.write(`${differing.length} files of web/dist differ: ${differing[0]}\n`)
  process.exitCode = 3
}
