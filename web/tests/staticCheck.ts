import { fileURLToPath } from 'node:url'

import nativePackage from '@typescript/native/package.json' with { type: 'json' }
import eslintPackage from 'eslint/package.json' with { type: 'json' }
import vueTscPackage from 'vue-tsc/package.json' with { type: 'json' }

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
  return { commands: [lockedCommand(checks[check].kind, leasedRun)] }
}

/** Runs the commands one after another; the first that fails ends the run with its exit code. */
export async function runInOrder(
  commands: readonly string[][],
  run: (command: string[]) => Promise<number>,
): Promise<number> {
  for (const command of commands) {
    const code = await run(command)
    if (code !== 0) return code
  }
  return 0
}

function main(args: string[]): Promise<number> {
  const leasedCommand = args[0] === '--leased-command'
  const [check, ...flags] = leasedCommand ? args.slice(1) : args
  if (check !== 'eslint' && check !== 'typecheck') throw new Error(`Unknown static check: ${check}`)
  const options = { cwd: process.cwd(), env: process.env }
  const run = (command: string[]) => spawnInherited(command, options)
  if (leasedCommand) {
    const forwarded = JSON.parse(Buffer.from(flags[0] ?? '', 'base64').toString('utf8')) as string[]
    return runInOrder(programs(check, forwarded), run)
  }
  const leased = Boolean(process.env.HEAVY_GATE_LEASE)
  const { commands, note } = staticCheck(check, flags, leased, lockAvailable)
  if (note) process.stderr.write(`${note}\n`)
  return runInOrder(commands, run)
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
