import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { forceNpmTook, runInOrder, staticCheck } from './staticCheck.ts'

it('refuses a forced type check whose --force npm took for itself, and no other run', () => {
  const taken = { npm_config_force: 'true' }
  // As `npm run typecheck --force` starts it, and then as `npm run typecheck -- --force` does.
  expect(forceNpmTook('typecheck', [], taken)).toContain('npm run typecheck -- --force')
  expect(forceNpmTook('typecheck', ['--force'], {})).toBeUndefined()
  expect(forceNpmTook('typecheck', ['--force'], taken)).toBeUndefined()
  expect(forceNpmTook('typecheck', [], {})).toBeUndefined()
  expect(forceNpmTook('eslint', ['.'], taken)).toBeUndefined()
})

describe('admission of the full web static checks', () => {
  it.each([
    ['eslint', 'web-eslint', ['.', '--max-warnings', '0', '--ignore-pattern', 'a file {k}.ts']],
    ['typecheck', 'web-vue-tsc', ['--force']],
  ] as const)('takes one lease for %s and preserves npm arguments', (check, kind, args) => {
    const { commands, note } = staticCheck(check, args, false, () => true)
    expect(commands).toHaveLength(1)
    const [argv = []] = commands
    const split = argv.indexOf('--')
    expect(argv.slice(0, split)).toContain(`--kind=${kind}`)
    const [node, runner, phase, leasedCheck, payload = ''] = argv.slice(split + 1)
    expect(node).toBe(process.execPath)
    expect(runner).toMatch(/staticCheck\.ts$/u)
    expect([phase, leasedCheck]).toEqual(['--leased-command', check])
    expect(JSON.parse(Buffer.from(payload, 'base64').toString('utf8'))).toEqual(args)
    expect(note).toBeUndefined()
  })

  it('checks types with the native compiler, then with vue-tsc, which gets the npm arguments', () => {
    const canLock = vi.fn(() => true)
    const { commands, note } = staticCheck('typecheck', ['--force'], true, canLock)
    expect(commands).toHaveLength(2)
    const [native = [], vue = []] = commands
    expect([native[0], vue[0]]).toEqual([process.execPath, process.execPath])
    // The JS package also provides a tsc.
    expect(native[1]?.replaceAll('\\', '/')).toMatch(/@typescript\/native\/bin\/tsc$/u)
    expect(native.slice(2)).toEqual(['--project', 'tsconfig.native.json'])
    expect(vue[1]).toMatch(/vue-tsc\.js$/u)
    expect(vue.slice(2)).toEqual(['--build', '--force'])
    // Under an inherited lease, such as the server browser build's, it asks for none.
    expect(note).toBeUndefined()
    expect(canLock).not.toHaveBeenCalled()
  })

  it('runs a short option directly and skips the Python probe', () => {
    const canLock = vi.fn(() => true)
    const args = ['.', '--print-config', 'a file.ts']
    const { commands, note } = staticCheck('eslint', args, false, canLock)
    expect(commands).toHaveLength(1)
    expect(commands[0]?.[1]).toMatch(/eslint\.js$/u)
    expect(commands[0]?.slice(2)).toEqual(args)
    expect(note).toBeUndefined()
    expect(canLock).not.toHaveBeenCalled()
  })

  it('tells the gate the size of an ESLint run, by its threads', () => {
    const { commands } = staticCheck('eslint', ['.'], false, () => true)
    expect(commands[0]).toContain('--size=4')
  })

  it('runs the same arguments directly when no Python can run the gate', () => {
    const args = ['.', '--fix', '--', '--cache', '--help']
    const { commands, note } = staticCheck('eslint', args, false, () => false)
    expect(commands).toHaveLength(1)
    expect(commands[0]?.[0]).toBe(process.execPath)
    expect(commands[0]?.[1]).toMatch(/eslint\.js$/u)
    expect(commands[0]?.slice(2)).toEqual(['--concurrency', '4', ...args])
    expect(note).toContain('without a lease')
  })
})

it('shows a type error of a browser spec and one of a component in one failed run', () => {
  // A checkout with this one's projects, under `web/` so that they find its `node_modules`.
  const web = fileURLToPath(new URL('..', import.meta.url))
  mkdirSync(join(web, 'test-results'), { recursive: true })
  const checkout = mkdtempSync(join(web, 'test-results', 'typecheck-'))
  onTestFinished(() => rmSync(checkout, { recursive: true, force: true }))
  const copy = join(checkout, 'web')
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(copy, name)), { recursive: true })
    writeFileSync(join(copy, name), text)
  }
  write('vite.config.ts', 'export {}\n')
  for (const project of ['', '.app', '.native', '.node', '.tests'])
    copyFileSync(join(web, `tsconfig${project}.json`), join(copy, `tsconfig${project}.json`))
  // The native compiler reads the spec and no component; only vue-tsc reads the component.
  write('tests/browser/wrong.spec.ts', "export const inSpec: number = 'text'\n")
  write(
    'src/Wrong.vue',
    '<script setup lang="ts">\nconst inComponent: number = \'text\'\n</script>\n\n' +
      '<template>{{ inComponent }}</template>\n',
  )

  const runner = fileURLToPath(new URL('staticCheck.ts', import.meta.url))
  const { status, stdout } = spawnSync(process.execPath, [runner, 'typecheck'], {
    cwd: copy,
    encoding: 'utf8',
    env: { ...process.env, HEAVY_GATE_LEASE: 'this-test' },
  })
  expect(stdout).toContain('tests/browser/wrong.spec.ts(1,14): error TS2322')
  expect(stdout).toContain('src/Wrong.vue(2,7): error TS2322')
  expect(status).not.toBe(0)
}, 120_000)

describe('the programs of one check', () => {
  it('run in order while each passes', async () => {
    const run = vi.fn((_command: string[]) => Promise.resolve(0))
    expect(await runInOrder([['first'], ['second']], run)).toBe(0)
    expect(run.mock.calls).toEqual([[['first']], [['second']]])
  })

  it('stop at the first that fails, with its exit code', async () => {
    const run = vi.fn((_command: string[]) => Promise.resolve(2))
    expect(await runInOrder([['first'], ['second']], run)).toBe(2)
    expect(run.mock.calls).toEqual([[['first']]])
  })
  it('all run when asked to, and the first failure gives the exit code', async () => {
    const codes = [2, 1, 0]
    const run = vi.fn((_command: string[]) => Promise.resolve(codes.shift() ?? 0))
    expect(await runInOrder([['first'], ['second'], ['third']], run, true)).toBe(2)
    expect(run).toHaveBeenCalledTimes(3)
  })
})
