import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { spawnInherited } from './heavyLock.ts'
import { namedFiles, wordsOf } from './namedFiles.ts'
import { runInOrder } from './staticCheck.ts'

/**
 * The static checks of chosen files, in seconds, so a finding comes before the commit rather than
 * from `npm run lint` minutes later:
 *
 *   npm run check:files -- <file> ...    Prettier, Stylelint, oxlint and ESLint over the files,
 *                                        with the thresholds of `npm run lint`, and the UI system
 *                                        when one is under `src/`
 *   npm run format:files -- <file> ...   the same files formatted by Prettier and Stylelint
 *   npm run check:files -- --changed     every file of `web/` that differs from `HEAD`, new ones
 *                                        too, or stands on the disk with another line ending than
 *                                        in Git, which `git status` does not show
 *   node web/tests/webFiles.ts staged    Prettier and Stylelint over what a commit would hold; the
 *                                        `pre-commit` hook `tests/commit_subjects.py` installs
 *
 * Both read their list by `namedFiles.ts`, so a directory, a glob, an empty list or a name that a
 * shell took apart into letters, as PowerShell's `@files` does with one string, starts nothing.
 * The types stay with `npm run typecheck`, which reads the whole program.
 */

const web = fileURLToPath(new URL('..', import.meta.url))
const SCRIPT = /\.(?:[cm]?[jt]s|vue)$/
const STYLED = /\.(?:css|vue)$/

/**
 * The environment for Git's own calls. To a hook in a linked worktree Git names its directory
 * alone, and then takes the folder a call starts in for the root of the tree.
 */
const environment: NodeJS.ProcessEnv =
  process.env.GIT_DIR && !process.env.GIT_WORK_TREE
    ? { ...process.env, GIT_DIR: resolve(process.env.GIT_DIR), GIT_WORK_TREE: resolve(web, '..') }
    : process.env

/** What Git answers from `web/`; a refusal of Git's is thrown. */
function git(...args: string[]): string {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- the caller's own Git, as every developer script here
  const { error, status, stderr, stdout } = spawnSync('git', args, {
    cwd: web,
    encoding: 'utf8',
    env: environment,
    maxBuffer: 256 * 1024 * 1024,
  })
  if (error) throw error
  if (status !== 0) throw new Error(`git ${args[0]} failed: ${stderr.trim()}`)
  return stdout
}

const listed = (...args: string[]) =>
  git(...args)
    .split('\0')
    .filter(Boolean)

/** The files of `git ls-files --eol -z` whose line endings on the disk are not those in Git. */
export function strayEndings(lines: readonly string[]): string[] {
  return lines.flatMap((line) => {
    const [, index, disk, file] = /^i\/(\S*)\s+w\/(\S*)\s+attr\/[^\t]*\t(.*)$/s.exec(line) ?? []
    return file && disk && index === 'lf' && disk !== 'lf' ? [file] : []
  })
}

function changedFiles(): string[] {
  return [
    ...new Set([
      ...listed('diff', '--name-only', '--diff-filter=d', '--relative', '-z', 'HEAD', '--', '.'),
      ...listed('ls-files', '--others', '--exclude-standard', '-z', '--', '.'),
      ...strayEndings(listed('ls-files', '--eol', '-z', '--', '.')),
    ]),
  ].filter((file) => !file.startsWith('dist/'))
}

/** One of the installed tools, by the program its package declares. */
function tool(name: string, ...args: string[]): string[] {
  const home = join(web, 'node_modules', name)
  const { bin } = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8')) as {
    bin: string | Record<string, string>
  }
  const program = typeof bin === 'string' ? bin : bin[name]
  if (!program) throw new Error(`${name} declares no program of its name`)
  return [process.execPath, join(home, program), ...args]
}

const when = (some: boolean, command: () => string[]) => (some ? [command()] : [])

/** The commands of a run over `files`, absolute paths in `web/`, the cheapest first. */
export function commandsFor(mode: 'check' | 'format', files: readonly string[]): string[][] {
  const names = files.map((file) => relative(web, file).replaceAll('\\', '/'))
  const scripts = names.filter((name) => SCRIPT.test(name))
  const styled = names.filter((name) => STYLED.test(name))
  // Stylelint takes no such list as Prettier's of what is not a source of ours: it is told so.
  const style = ['--allow-empty-input', ...styled]
  if (mode === 'format')
    return [
      ...when(styled.length > 0, () => tool('stylelint', '--fix', ...style)),
      tool('prettier', '--write', ...names),
    ]
  return [
    tool('prettier', '--check', ...names),
    ...when(styled.length > 0, () => tool('stylelint', ...style)),
    ...when(scripts.length > 0, () =>
      tool('oxlint', '--type-aware', '--no-error-on-unmatched-pattern', ...scripts),
    ),
    ...when(scripts.length > 0, () =>
      tool('eslint', '--max-warnings', '0', '--no-warn-ignored', ...scripts),
    ),
    ...when(
      names.some((name) => name.startsWith('src/')),
      () => [process.execPath, join(web, 'scripts/check-ui-system.mjs')],
    ),
  ]
}

/** What a run asks and starts, and where the command was started. */
interface FilesIo {
  caller: string
  changed: () => string[]
  spawn: (command: string[]) => Promise<number>
  write: (text: string) => void
}

/** Checks or formats the files `args` name; a refusal starts nothing and is 2. */
export async function runWebFiles(
  mode: 'check' | 'format',
  args: readonly string[],
  io: FilesIo,
): Promise<number> {
  const refused = (reason: string) => {
    io.write(`Refused, no file was read or written: ${reason}\n`)
    return 2
  }
  const words = wordsOf(args)
  const options = words.filter((word) => word.startsWith('-'))
  const unknown = options.filter((option) => option !== '--changed')
  if (unknown.length > 0) return refused(`no such option: ${unknown.join(', ')}`)
  const names = words.filter((word) => !word.startsWith('-'))
  const whole = options.length > 0
  if (whole && names.length > 0) return refused('--changed names the files itself')
  if (!whole && names.length === 0)
    return refused(`no file was given. Name each, as in npm run ${mode}:files -- src/main.ts`)
  const { files, missing } = namedFiles(whole ? io.changed() : names, web, io.caller)
  if (missing.length > 0)
    return refused(
      `no such file: ${missing.join(', ')}; a name is one file's path from web/ or from the ` +
        'directory the command started in, not a directory or a glob',
    )
  const outside = files.filter((file) => relative(web, file).startsWith('..'))
  if (outside.length > 0) return refused(`not under web/: ${outside.join(', ')}`)
  if (files.length === 0) {
    io.write('No file of web/ differs from HEAD\n')
    return 0
  }
  return runInOrder(commandsFor(mode, files), io.spawn, mode === 'check')
}

/** What Prettier finds in `code` as `file` would hold it; nothing for a file it does not format. */
async function formatFindings(file: string, code: string): Promise<string[]> {
  const { default: prettier } = await import('prettier')
  const { ignored, inferredParser } = await prettier.getFileInfo(file, {
    ignorePath: join(web, '.prettierignore'),
  })
  if (ignored || !inferredParser) return []
  const options = { ...(await prettier.resolveConfig(file)), filepath: file }
  try {
    return (await prettier.check(code, options)) ? [] : ['not as Prettier writes it']
  } catch {
    return ['Prettier cannot read it']
  }
}

/** What Stylelint finds in `code`, by line; nothing for a file with no styles. */
async function styleFindings(file: string, code: string): Promise<string[]> {
  if (!STYLED.test(file)) return []
  const { default: stylelint } = await import('stylelint')
  const { results } = await stylelint.lint({ code, codeFilename: file, cwd: web })
  return results.flatMap(({ warnings }) =>
    warnings.map(({ line, text }) => `line ${line}: ${text}`),
  )
}

/**
 * What the two refuse in the staged content of `web/`, by file. It reads the index rather than
 * the disk, so a file staged in part is judged as the commit would hold it.
 */
async function stagedFindings(): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>()
  const names = listed('diff', '--cached', '--name-only', '--diff-filter=d', '--relative', '-z')
  for (const name of names.filter((one) => !one.startsWith('dist/'))) {
    const file = join(web, name)
    const code = git('show', `:./${name}`)
    const findings = [...(await formatFindings(file, code)), ...(await styleFindings(file, code))]
    if (findings.length > 0) found.set(name, findings)
  }
  return found
}

async function checkStaged(): Promise<number> {
  const found = await stagedFindings()
  if (found.size === 0) return 0
  const lines = [...found].flatMap(([name, said]) => said.map((one) => `  web/${name}: ${one}`))
  process.stderr.write(
    `web format refused, nothing was committed:\n${lines.join('\n')}\n` +
      `Run npm --prefix web run format:files -- ${[...found.keys()].join(' ')}, then stage them ` +
      'again. A commit that must hold them as they are: git -c hook.valkama-web-format.enabled=false commit\n',
  )
  return 1
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : ''
if (entry === import.meta.url) {
  const [mode, ...args] = process.argv.slice(2)
  if (mode === 'staged') process.exitCode = await checkStaged()
  else if (mode === 'check' || mode === 'format')
    process.exitCode = await runWebFiles(mode, args, {
      caller: process.env.INIT_CWD ?? process.cwd(),
      changed: changedFiles,
      spawn: (command) => spawnInherited(command, { cwd: web, env: process.env }),
      write: (text) => process.stderr.write(text),
    })
  else throw new Error(`Unknown run over files: ${mode}`)
}
