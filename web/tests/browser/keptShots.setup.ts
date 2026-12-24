import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { runResults, runShots } from './browserRun.ts'
import {
  keepFailures,
  keptCount,
  keptRuns,
  removeStaleRuns,
  runName,
  shotRunVariable,
} from './keptShots.ts'

const web = fileURLToPath(new URL('../..', import.meta.url))

/**
 * Names this run's directory of kept files in `shotRunVariable` before any worker starts, so
 * every worker keeps into the same one, and removes the runs of this port past the newest
 * ten. At the end it keeps what Playwright left of the failed tests, which the next run on this
 * port would empty, and says where the run's files are, when it kept any. A run that is killed
 * ends without this: its results stay where Playwright wrote them until that next run.
 */
export default function keepThisRunsShots(): () => void {
  const root = join(web, runShots)
  const run = join(root, runName(new Date()))
  process.env[shotRunVariable] = run
  removeStaleRuns(root, keptRuns - 1)
  return () => {
    const { kept, left } = keepFailures(join(web, runResults), run)
    if (existsSync(run))
      process.stdout.write(
        `Kept ${keptCount(run)} files in ${relative(web, run)}, ${kept} of them of failed tests\n`,
      )
    if (left > 0)
      process.stdout.write(
        `${left} files of failed tests did not fit and stay in ${runResults} ` +
          'until the next run on this port\n',
      )
  }
}
