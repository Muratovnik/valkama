import { describe, expect, it } from 'vitest'

import { runAllowed } from './browser/allowedRun.ts'
import { allowed, many, runner, serverSpecs } from './support/allowedRunIo.ts'

/** An outer npm run was given a list, and this one names its own. */
const outerSpecs = () => ({ npm_config_specs: 'outer.txt' })
/** What npm names for a run that lost nothing: its own settings. */
const npmAlone = () => ({
  npm_config_cache: 'c',
  npm_config_browser: 'edge',
  npm_config_yes: 'true',
})

describe('Playwright admission requests', () => {
  it('runs under a store when it names the server project, in either form', async () => {
    for (const argv of [['--project=server'], ['--project', 'server']]) {
      const { io, playwright, written } = runner({}, many, true, true)
      expect(await runAllowed([...argv, '--workers=6'], io)).toBe(0)
      expect(playwright).toHaveBeenCalledOnce()
      expect(written).toEqual([serverSpecs])
      expect(playwright.mock.calls[0]?.[0]).toContain('--project=server')
      expect(playwright.mock.calls[0]?.[2]).toEqual({ kind: 'browser-server', size: 4, want: 1 })
    }
  })

  it('requires a record for the full server project, and accepts a targeted server run or --list', async () => {
    const full = runner({}, many, true)
    expect(await runAllowed(['--project=server'], full.io)).toBe(2)
    expect(full.said[0]).toContain('a full server project run goes through tests/run_record.py')
    expect(full.written).toEqual([])
    expect(full.playwright).not.toHaveBeenCalled()

    const listed = runner({}, many, true)
    expect(await runAllowed(['--project=server', '--list'], listed.io)).toBe(0)
    expect(listed.written).toEqual([serverSpecs])
    expect(listed.playwright.mock.calls[0]?.[2]).toBeNull()

    const targeted = runner({ 'batch.txt': serverSpecs[0] ?? '' }, many, true)
    expect(await runAllowed(['--project=server', '--specs=batch.txt'], targeted.io)).toBe(0)
    expect(targeted.written).toEqual([[serverSpecs[0]]])
    expect(targeted.playwright.mock.calls[0]?.[2]).toEqual({
      kind: 'browser-server',
      size: 1,
      want: 1,
    })
  })

  it('sizes a selected project and refuses a list that contains a spec of another project', async () => {
    const listed = runner({}, [], false, true)
    expect(await runAllowed(['--project=harness'], listed.io)).toBe(0)
    expect(listed.written).toEqual([['ui-buttons.spec.ts']])
    expect(listed.said).toContain('Named project spec files: ui-buttons.spec.ts')

    const batch = runner({ 'batch.txt': allowed.join('\n') })
    expect(await runAllowed(['--project=harness', '--specs=batch.txt'], batch.io)).toBe(2)
    expect(batch.said[0]).toContain('runs production-settings.spec.ts:')
    expect(batch.written).toEqual([])
    expect(batch.playwright).not.toHaveBeenCalled()

    const both = runner({ 'batch.txt': allowed.join('\n') })
    expect(
      await runAllowed(['--project=harness', '--project=PROD*', '--specs=batch.txt'], both.io),
    ).toBe(0)
    expect(both.written).toEqual([allowed])
  })

  it('requests the explicit worker limit for a recorded batch', async () => {
    for (const option of [['--workers=6'], ['-j', '6'], ['-j6']]) {
      const batch = runner({ 'batch.txt': many.join('\n') }, many, false, true)
      expect(await runAllowed(['--specs=batch.txt', ...option], batch.io)).toBe(0)
      expect(batch.playwright.mock.calls[0]?.[2]).toEqual({
        kind: 'browser-suite-workers',
        size: 11,
        want: 6,
      })
    }
  })

  it('accepts a worker percentage and rounds a fractional worker up to one', async () => {
    const suite = runner({}, many, false, true)
    const { cpus } = await import('node:os')
    const expected = Math.min(13, Math.max(1, Math.floor(cpus().length / 4)))
    expect(await runAllowed(['--workers=25%'], suite.io)).toBe(0)
    expect(suite.playwright.mock.calls[0]?.[2]).toEqual({
      kind: 'browser-suite-workers',
      size: 13,
      want: expected,
    })
  })

  it('refuses a run whose option npm kept, rather than start the suite without it', async () => {
    // As npm 11 names them to the script when the `--` before them is lost.
    const lost = {
      npm_config_specs: '--specs',
      npm_config_project: '--project',
      npm_config_list: '--list',
      npm_config_with_clipboard: '--with-clipboard',
      npm_config_max_failures: '--max-failures',
    }
    for (const [variable, flag] of Object.entries(lost)) {
      const { io, playwright, prepareApp, said } = runner({}, many, false, true)
      const environment = () => ({ [variable]: 'true' })
      expect(await runAllowed([], { ...io, environment })).toBe(2)
      expect(said).toEqual([
        expect.stringContaining(`Refused, no test ran: npm took ${flag} for its own`),
      ])
      expect(prepareApp).not.toHaveBeenCalled()
      expect(playwright).not.toHaveBeenCalled()
    }
  })

  it('runs the option npm also names when the run was given it, and the suite under npm alone', async () => {
    const listed = runner({ 'one.txt': allowed[0] }, many, false, true)
    const argv = ['--specs', 'one.txt']
    expect(await runAllowed(argv, { ...listed.io, environment: outerSpecs })).toBe(0)
    expect(listed.written).toEqual([[allowed[0]]])

    const suite = runner({}, many, false, true)
    expect(await runAllowed([], { ...suite.io, environment: npmAlone })).toBe(0)
    expect(suite.written).toEqual([[...allowed, ...many]])
  })
})
