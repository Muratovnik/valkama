import { fileURLToPath } from 'node:url'

import nativePackage from '@typescript/native/package.json' with { type: 'json' }
import eslintPackage from 'eslint/package.json' with { type: 'json' }
import vueTscPackage from 'vue-tsc/package.json' with { type: 'json' }

import { lockAvailable, lockedCommand, spawnInherited } from './heavyLock.ts'

const tools = {
  'eslint': {
    bin: eslintPackage.bin.eslint,
    manifest: 'eslint/package.json',
    kind: 'web-eslint',
  },
  // Both the native compiler and the JS API used by Vue can install a tsc
  // binary. Resolve the requested package directly, independent of npm order.
  'tsc': {
    bin: nativePackage.bin.tsc,
    manifest: '@typescript/native/package.json',
    kind: 'web-vue-tsc',
  },
  'vue-tsc': {
    bin: vueTscPackage.bin['vue-tsc'],
    manifest: 'vue-tsc/package.json',
    kind: 'web-vue-tsc',
  },
} as const

type Tool = keyof typeof tools

function command(tool: Tool, args: readonly string[]): string[] {
  const { bin, manifest } = tools[tool]
  const cli = fileURLToPath(new URL(bin, import.meta.resolve(manifest)))
  return [process.execPath, cli, ...args]
}

function shortRun(tool: Tool, args: readonly string[]): boolean {
  const stop = args.indexOf('--')
  const options = stop === -1 ? args : args.slice(0, stop)
  const short = ['--help', '-h', '--version', '-v']
  short.push(...(tool === 'eslint' ? ['--print-config'] : ['--dry', '--clean']))
  return options.some((arg) => short.includes(arg))
}

/** The full check takes its own lease unless it already runs as part of a leased job. */
export function staticCheck(
  tool: Tool,
  args: readonly string[],
  leased: boolean,
  canLock: () => boolean,
): { argv: string[]; note?: string } {
  const direct = command(tool, args)
  if (leased || shortRun(tool, args)) return { argv: direct }
  if (!canLock())
    return {
      argv: direct,
      note: `No Python here runs tests/heavy_gate.py: ${tool} runs without a lease at the heavy-process gate`,
    }

  // The gate expands {k} in its command. Keep a literal {k} in any npm argument intact.
  const payload = Buffer.from(JSON.stringify(args)).toString('base64')
  return {
    argv: lockedCommand(tools[tool].kind, [
      process.execPath,
      fileURLToPath(import.meta.url),
      '--leased-command',
      tool,
      payload,
    ]),
  }
}

function main(args: string[]): Promise<number> {
  const leasedCommand = args[0] === '--leased-command'
  const [tool, ...flags] = leasedCommand ? args.slice(1) : args
  if (tool !== 'eslint' && tool !== 'tsc' && tool !== 'vue-tsc')
    throw new Error(`Unknown static check: ${tool}`)
  const options = { cwd: process.cwd(), env: process.env }
  if (leasedCommand) {
    const forwarded = JSON.parse(Buffer.from(flags[0] ?? '', 'base64').toString('utf8')) as string[]
    return spawnInherited(command(tool, forwarded), options)
  }
  const run = staticCheck(tool, flags, Boolean(process.env.HEAVY_GATE_LEASE), lockAvailable)
  if (run.note) process.stderr.write(`${run.note}\n`)
  return spawnInherited(run.argv, options)
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
