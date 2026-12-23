/** A request the runner will not start Playwright for; its message says why. */
export class Refusal extends Error {}

/** What the command line asks for. */
export interface Request {
  /** Options passed on to Playwright as they are. */
  playwright: string[]
  projects: string[]
  /** Clipboard specs named to run all the same. */
  withClipboard: string[]
  /** A file naming the specs to run, one a line; without it, the whole allowed set. */
  listFile?: string
  workers?: string
}

/** What `--with-clipboard` takes to name every clipboard spec. */
export const everyClipboardSpec = 'all'

/**
 * The options of `playwright test` that take a value, by every spelling, each mapped to its long
 * form. Its value may come as the next argument as well as after `=`; it goes on to Playwright
 * after `=` either way, since a short flag takes `=` as part of its value. An option whose value
 * is optional (`--update-snapshots`, `--only-changed`, `--shuffle`, `--debug`) is not here: a
 * word after it may be the next thing asked for, so that one takes its value after `=` alone.
 */
const playwrightValueFlags = new Map(
  [
    ['--add-reporter'],
    ['--browser'],
    ['--config', '-c'],
    ['--global-timeout'],
    ['--grep', '-g'],
    ['--grep-invert', '-G'],
    ['--last-failed-file'],
    ['--max-failures'],
    ['--output'],
    ['--project'],
    ['--repeat-each'],
    ['--reporter'],
    ['--retries'],
    ['--run-agents'],
    ['--shard'],
    ['--test-list'],
    ['--test-list-invert'],
    ['--timeout'],
    ['--trace'],
    ['--tsconfig'],
    ['--ui-host'],
    ['--ui-port'],
    ['--update-source-method'],
    ['--workers', '-j'],
  ].flatMap(([long = '', short]) => [
    [long, long],
    ...(short === undefined ? [] : [[short, long] as const]),
  ]),
)

/**
 * The flags of the runner's own, each with what it takes; the value follows `=` or comes as the
 * next argument.
 */
const ownValues: Record<string, string> = {
  '--specs': 'a list file',
  '--with-clipboard': `a clipboard spec's name, or ${everyClipboardSpec}`,
}

/** Playwright's options that take no value or an optional one and select or slow what runs. */
const playwrightSwitches = [
  '--debug',
  '--headed',
  '--last-failed',
  '--list',
  '--only-changed',
  '--pass-with-no-tests',
  '--shuffle',
  '--ui',
]

/** An option of npm's own as well: npm names it in the environment whoever set it. */
const npmsOwn = new Set(['--browser'])

/**
 * The options npm took for its own instead of passing them on, as it does with every option
 * before the `--` of `npm run <script> -- <options>`: it only warns, and names each to the script
 * as `npm_config_<option>`. A shell can drop that `--` on the way, as PowerShell drops an unquoted
 * one, and a run that lost its `--specs` is the whole suite. An option the script was given as
 * well is not lost.
 */
export function optionsNpmTook(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): string[] {
  const given = new Set(
    argv.map((word) => {
      const flag = word.split('=', 1)[0]
      return playwrightValueFlags.get(flag) ?? flag
    }),
  )
  const known = new Set([
    ...Object.keys(ownValues),
    ...playwrightValueFlags.values(),
    ...playwrightSwitches,
  ])
  return [...known].filter((flag) => {
    const variable = `npm_config_${flag.slice('--'.length).replaceAll('-', '_')}`
    return env[variable] !== undefined && !given.has(flag) && !npmsOwn.has(flag)
  })
}

/**
 * The files `playwright test` was given on `argv`, a process's whole command line, as it was given
 * them: each a pattern of a spec's path, perhaps with a line. None on any other command line.
 */
export function namedFiles(argv: readonly string[]): string[] {
  const [, program = '', command, ...rest] = argv
  if (command !== 'test' || !/[\\/]@?playwright(?:[\\/]|$)/.test(program)) return []
  const files: string[] = []
  for (let word = rest.shift(); word !== undefined; word = rest.shift()) {
    if (word === '--') return [...files, ...rest]
    const long = playwrightValueFlags.get(word)
    if (long === '--project') takeProjects(rest)
    else if (long !== undefined) rest.shift()
    else if (!word.startsWith('-')) files.push(word)
  }
  return files
}

/** The next argument as a flag's value; one that is itself an option is not taken for one. */
function nextValue(flag: string, rest: string[]): string {
  const value = rest[0]
  if (value === undefined || value === '' || value.startsWith('-')) throw needsValue(flag)
  rest.shift()
  return value
}

function needsValue(flag: string): Refusal {
  const what = Object.hasOwn(ownValues, flag) ? ownValues[flag] : 'a value'
  return new Refusal(
    `${flag} needs ${what}: give it as the next word or after "=" (${flag}=<value>), ` +
      'which is also how to give one that begins with "-"',
  )
}

function takeProjects(rest: string[]): string[] {
  const end = rest.findIndex((value) => !value || value.startsWith('-'))
  return rest.splice(0, end === -1 ? rest.length : end)
}

function setValue(
  request: Request,
  flag: string,
  inline: string | undefined,
  rest: string[],
): void {
  const value = inline ?? nextValue(flag, rest)
  if (!value) throw needsValue(flag)
  switch (flag) {
    case '--specs': {
      request.listFile = value
      break
    }
    case '--with-clipboard': {
      request.withClipboard.push(value)
      break
    }
    case '--project': {
      request.projects.push(value, ...(inline === undefined ? takeProjects(rest) : []))
      break
    }
    case '--workers': {
      request.workers = value
      break
    }
    case '--test-list': {
      throw new Refusal('name the files with --specs=<file>, so the runner can verify the list')
    }
    default: {
      request.playwright.push(`${flag}=${value}`)
    }
  }
}

export function parseArguments(argv: readonly string[]): Request {
  const request: Request = { playwright: [], projects: [], withClipboard: [] }
  const rest = [...argv]
  for (let raw = rest.shift(); raw !== undefined; raw = rest.shift()) {
    const argument = /^-j[^=]/.test(raw) ? `--workers=${raw.slice(2)}` : raw
    const [flag = '', inline] = argument.split(/=(.*)/s)
    const long =
      playwrightValueFlags.get(flag) ?? (Object.hasOwn(ownValues, flag) ? flag : undefined)
    if (long !== undefined) setValue(request, long, inline, rest)
    else if (argument.startsWith('-') && argument !== '--') request.playwright.push(argument)
    else {
      throw new Refusal(
        `"${argument}" is not an option: name specs in a file with --specs=<file>, ` +
          'and give an option the runner does not know its value after "="',
      )
    }
  }
  return request
}
