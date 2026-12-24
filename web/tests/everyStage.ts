import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { spawnInherited } from './heavyLock.ts'
import { runInOrder } from './staticCheck.ts'

/**
 * `node tests/everyStage.ts <script> ...`: the npm scripts named, in that order and each to its
 * end, whatever the ones before it found. `npm run lint` is run so: a chain of `&&` stops at the
 * first stage that fails, and what the later ones find would wait for another run. It ends with
 * the first failure's exit code and names the stages that failed, whose findings may stand far
 * above the end of the log.
 *
 * A stage with arguments is one word: `"lint:js -- --no-cache"`. `tests/record_chain.py` reads
 * the stages from this command, to know what a passed `npm test` ran.
 */

/** What a run starts and says, so a test can stand in for each. */
interface StageIo {
  /** Runs `npm run` with these words and resolves with its exit code. */
  npmRun: (words: readonly string[]) => Promise<number>
  write: (text: string) => void
}

export async function runStages(stages: readonly string[], io: StageIo): Promise<number> {
  const failed: string[] = []
  const code = await runInOrder(
    stages.map((stage) => stage.split(' ')),
    async (words) => {
      const ended = await io.npmRun(words)
      if (ended !== 0) failed.push(`${words[0]} (exit ${ended})`)
      return ended
    },
    true,
  )
  if (failed.length > 0)
    io.write(`Failed stages, ${failed.length} of ${stages.length}: ${failed.join(', ')}\n`)
  return code
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : ''
if (entry === import.meta.url) {
  // npm names itself to a script it runs; its command file on Windows would need a shell.
  const npm = process.env.npm_execpath
  if (npm === undefined) throw new Error('Run it through npm, as npm run lint does')
  process.exitCode = await runStages(process.argv.slice(2), {
    npmRun: (words) =>
      spawnInherited([process.execPath, npm, 'run', ...words], {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        env: process.env,
      }),
    write: (text) => process.stderr.write(text),
  })
}
