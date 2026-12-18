import { describe, expect, it, vi } from 'vitest'

import { staticCheck } from './staticCheck.ts'

describe('admission of the full web static checks', () => {
  it.each([
    ['eslint', 'web-eslint', ['.', '--max-warnings', '0', '--ignore-pattern', 'a file {k}.ts']],
    ['tsc', 'web-vue-tsc', ['--project', 'tsconfig.native.json']],
    ['vue-tsc', 'web-vue-tsc', ['--build', '--force']],
  ] as const)('uses the %s profile and preserves npm arguments', (tool, kind, args) => {
    const { argv, note } = staticCheck(tool, args, false, () => true)
    const split = argv.indexOf('--')
    expect(argv.slice(0, split)).toContain(`--kind=${kind}`)
    const [node, runner, phase, childTool, payload = ''] = argv.slice(split + 1)
    expect(node).toBe(process.execPath)
    expect(runner).toMatch(/staticCheck\.ts$/u)
    expect([phase, childTool]).toEqual(['--leased-command', tool])
    expect(JSON.parse(Buffer.from(payload, 'base64').toString('utf8'))).toEqual(args)
    expect(note).toBeUndefined()
  })

  it('runs the native compiler even when the JS package also provides tsc', () => {
    const { argv } = staticCheck('tsc', ['--version'], false, () => false)
    expect(argv[1]?.replaceAll('\\', '/')).toMatch(/@typescript\/native\/bin\/tsc$/u)
  })

  it('lets the server browser build use its inherited lease', () => {
    const canLock = vi.fn(() => true)
    const { argv, note } = staticCheck('vue-tsc', ['--build'], true, canLock)
    expect(argv[0]).toBe(process.execPath)
    expect(argv[1]).toMatch(/vue-tsc\.js$/u)
    expect(argv.slice(2)).toEqual(['--build'])
    expect(note).toBeUndefined()
    expect(canLock).not.toHaveBeenCalled()
  })

  it('runs a short option directly and skips the Python probe', () => {
    const canLock = vi.fn(() => true)
    const { argv, note } = staticCheck(
      'eslint',
      ['.', '--print-config', 'a file.ts'],
      false,
      canLock,
    )
    expect(argv[1]).toMatch(/eslint\.js$/u)
    expect(argv.slice(2)).toEqual(['.', '--print-config', 'a file.ts'])
    expect(note).toBeUndefined()
    expect(canLock).not.toHaveBeenCalled()
  })

  it('runs the same arguments directly when no Python can run the gate', () => {
    const args = ['.', '--fix', '--', '--help']
    const { argv, note } = staticCheck('eslint', args, false, () => false)
    expect(argv[0]).toBe(process.execPath)
    expect(argv[1]).toMatch(/eslint\.js$/u)
    expect(argv.slice(2)).toEqual(args)
    expect(note).toContain('without a lease')
  })
})
