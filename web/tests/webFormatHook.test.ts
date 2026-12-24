/**
 * What the `pre-commit` hook of `tests/commit_subjects.py` runs, over an index of the test's own:
 * the commit is judged by what is staged, whatever stands on the disk. Git's directory is made up,
 * so nothing is staged or written in the checkout.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../..', import.meta.url))
const script = fileURLToPath(new URL('webFiles.ts', import.meta.url))
let directory = ''

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'vk-web-format-'))
  git(['init', '--quiet', directory], '', process.env)
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

/**
 * The environment Git gives a hook in a linked worktree: its directory with no word of the tree,
 * and its index named from the root, where the hook starts.
 */
const environment = (): NodeJS.ProcessEnv => ({
  ...process.env,
  GIT_DIR: join(directory, '.git'),
  GIT_INDEX_FILE: relative(root, join(directory, '.git', 'index')),
})

function git(args: string[], input: string, env = environment()): string {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- the Git the hook itself runs
  const run = spawnSync('git', args, { cwd: root, encoding: 'utf8', env, input })
  expect(run.stderr).toBe('')
  return run.stdout.trim()
}

/** Stages `content` as `name`, and runs the hook over it. */
function staged(files: Record<string, string>) {
  for (const [name, content] of Object.entries(files)) {
    const blob = git(['hash-object', '-w', '--stdin'], content)
    git(['update-index', '--add', '--cacheinfo', `100644,${blob},${name}`], '')
  }
  const { status, stderr } = spawnSync(process.execPath, [script, 'staged'], {
    cwd: root,
    encoding: 'utf8',
    env: environment(),
  })
  return { status, stderr }
}

it('refuses what Prettier or Stylelint would change, naming each file', () => {
  const styled = '<template>\n  <p class="a">a</p>\n</template>\n\n<style scoped>\n'
  const { status, stderr } = staged({
    // On the disk the first is as Prettier writes it.
    'web/tests/unitRun.ts': 'const a = "a";\n',
    'web/src/Probe.vue': `${styled}.a {\n  color: var(--ink);\n  position: relative;\n}\n</style>\n`,
    'web/src/probe.ts': "export const a = 'a'\n",
  })
  expect(stderr).toContain('web/tests/unitRun.ts: not as Prettier writes it')
  expect(stderr).toMatch(/web\/src\/Probe\.vue: line 8: .*position/)
  expect(stderr).not.toContain('probe.ts:')
  expect(stderr).toContain('format:files -- src/Probe.vue tests/unitRun.ts')
  expect(status).toBe(1)
})

it('lets through what is formatted, what is not the web’s and what no formatter owns', () => {
  const { status, stderr } = staged({
    'web/src/probe.ts': "export const a = 'a'\n",
    'web/tests/fixtures/server/probe.json': '{"a":\n1}\n',
    'web/dist/probe.js': 'const a = "a";\n',
    'server/probe.ts': 'const a = "a";\n',
  })
  expect([status, stderr]).toEqual([0, ''])
})
