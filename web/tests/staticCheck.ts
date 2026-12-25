import { fileURLToPath } from 'node:url'

import nativePackage from '@typescript/native/package.json' with { type: 'json' }
import eslintPackage from 'eslint/package.json' with { type: 'json' }
import vueTscPackage from 'vue-tsc/package.json' with { type: 'json' }

import { eslintRun, removeReplacedCaches } from './eslintCache.ts'
import { lockAvailable, lockedCommand, spawnInherited } from './heavyLock.ts'

/**
 * Each full check with the kind of its lease and the programs that lease covers, in the order
 * they run. The arguments given to npm go to the last program.
 */
const checks = {
  eslint: {
    kind: 'web-eslint',
    short: ['--print-config'],
    programs: [{ manifest: 'eslint/package.json', bin: eslintPackage.bin.eslint, args: [] }],
  },
  typecheck: {
    kind: 'web-vue-tsc',
    short: ['--dry', '--clean'],
    programs: [
      // Both the native compiler and the JS API used by Vue can install a tsc
      // binary. Resolve the requested package directly, independent of npm order.
      {
        manifest: '@typescript/native/package.json',
        bin: nativePackage.bin.tsc,
        args: ['--project', 'tsconfig.native.json'],
      },
      { manifest: 'vue-tsc/package.json', bin: vueTscPackage.bin['vue-tsc'], args: ['--build'] },
    ],
  },
} as const

type Check = keyof typeof checks

function programs(check: Check, args: readonly string[]): string[][] {
  const passes =
    check === 'eslint' && !shortRun(check, args) ? eslintRun(args, process.cwd()).passes : [args]
  return passes.flatMap((pass) => commandsOf(check, pass))
}

function commandsOf(check: Check, args: readonly string[]): string[][] {
  const all = checks[check].programs
  return all.map(({ manifest, bin, args: own }, index) => {
    const cli = fileURLToPath(new URL(bin, import.meta.resolve(manifest)))
    return [process.execPath, cli, ...own, ...(index === all.length - 1 ? args : [])]
  })
}

function shortRun(check: Check, args: readonly string[]): boolean {
  const stop = args.indexOf('--')
  const options = stop === -1 ? args : args.slice(0, stop)
  const short = new Set<string>(['--help', '-h', '--version', '-v', ...checks[check].short])
  return options.some((arg) => short.has(arg))
}

/**
 * The commands of a full check, to run in order. The check takes one lease for all its programs
 * unless it already runs as part of a leased job.
 */
export function staticCheck(
  check: Check,
  args: readonly string[],
  leased: boolean,
  canLock: () => boolean,
): { commands: string[][]; note?: string } {
  const direct = programs(check, args)
  if (leased || shortRun(check, args)) return { commands: direct }
  if (!canLock())
    return {
      commands: direct,
      note: `No Python here runs tests/heavy_gate.py: ${check} runs without a lease at the heavy-process gate`,
    }

  // The gate expands {k} in its command. Keep a literal {k} in any npm argument intact.
  const payload = Buffer.from(JSON.stringify(args)).toString('base64')
  const leasedRun = [
    process.execPath,
    fileURLToPath(import.meta.url),
    '--leased-command',
    check,
    payload,
  ]
  // The gate keeps a profile per size: a run over a warm cache takes a tenth of a full one's memory.
  const size = check === 'eslint' ? eslintRun(args, process.cwd()).threads : undefined
  return { commands: [lockedCommand(checks[check].kind, leasedRun, { size })] }
}

/**
 * Runs the commands one after another and ends with the first failure's exit code: at once, or
 * with `all` after the rest have run too, so one run shows what each of them found.
 */
export async function runInOrder(
  commands: readonly string[][],
  run: (command: string[]) => Promise<number>,
  all = false,
): Promise<number> {
  let failure = 0
  for (const command of commands) {
    const code = await run(command)
    failure ||= code
    if (failure !== 0 && !all) return failure
  }
  return failure
}

/**
 * Why the check does not start: npm kept `--force` for itself, as `npm run typecheck --force`
 * makes it, and vue-tsc would run without it under a command that reads as forced.
 */
export function forceNpmTook(
  check: Check,
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  return check !== 'typecheck' || !env.npm_config_force || args.includes('--force')
    ? undefined
    : 'Refused, nothing was checked: npm took --force for itself, and the types would be checked ' +
        'from the cache. A forced check is npm run typecheck -- --force, with the -- quoted in ' +
        "PowerShell ('--'); without --force the check reads what changed."
}

function main(args: string[]): Promise<number> {
  const leasedCommand = args[0] === '--leased-command'
  const [check, ...flags] = leasedCommand ? args.slice(1) : args
  if (check !== 'eslint' && check !== 'typecheck') throw new Error(`Unknown static check: ${check}`)
  const options = { cwd: process.cwd(), env: process.env }
  const run = (command: string[]) => spawnInherited(command, options)
  const forwarded = leasedCommand
    ? (JSON.parse(Buffer.from(flags[0] ?? '', 'base64').toString('utf8')) as string[])
    : flags
  const refusal = forceNpmTook(check, forwarded, process.env)
  if (refusal) {
    process.stderr.write(`${refusal}\n`)
    return Promise.resolve(2)
  }
  const leased = leasedCommand || Boolean(process.env.HEAVY_GATE_LEASE)
  const { commands, note } = staticCheck(check, forwarded, leased, lockAvailable)
  if (note) process.stderr.write(`${note}\n`)
  if (check === 'eslint') removeReplacedCaches(process.cwd())
  // Each program of a check finds what the other does not: the passes of ESLint hold different
  // rules, and only vue-tsc reads the components. So the second runs after a failed first.
  return runInOrder(commands, run, true)
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
