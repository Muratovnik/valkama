/**
 * The runner of the allowed browser set. Playwright given no spec runs the whole suite,
 * clipboard specs included, so every way to an empty or wrong list has to stop before
 * Playwright starts. Playwright is stood in for here: a refusal that failed would otherwise
 * start the very run it exists to prevent.
 */

import { describe, expect, it, vi } from 'vitest'

import { playwrightEnvironment, realIo, runAllowed } from './browser/allowedRun.ts'
import { clipboardOptIn, clipboardSpecs } from './browser/clipboardSpecs.ts'
import { timedList } from './browser/timedChecks.ts'
import { spawnInherited } from './heavyLock.ts'
import {
  allowed,
  clipboardSpec,
  harnessMatch,
  ignored,
  legacyIgnore,
  many,
  productionMatch,
  runner,
  scratch,
} from './support/allowedRunIo.ts'

// The process start the real runner goes through, stood in for: no Playwright starts here.
vi.mock('./heavyLock.ts', async (actual) => ({
  ...(await actual<typeof import('./heavyLock.ts')>()),
  spawnInherited: vi.fn(() => Promise.resolve(0)),
}))

describe('the allowed browser run', () => {
  it('runs every spec but the clipboard ones, through a list file rather than the command line', async () => {
    const { io, playwright, said, written } = runner()
    expect(await runAllowed(['--workers=4'], io)).toBe(0)
    expect(written).toEqual([allowed])
    const [args, clipboard] = playwright.mock.calls[0] ?? []
    expect(args?.slice(0, 2)).toEqual(['test', '--test-list=list.txt'])
    expect(args?.at(-1)).toBe('--workers=4')
    expect(clipboard).toBe(false)
    expect(said.join('\n')).toContain(`clipboard specs left out: ${clipboardSpecs.join(', ')}`)
  })

  it('refuses a list file that does not exist, and starts nothing', async () => {
    const { io, playwright, said } = runner()
    expect(await runAllowed(['--specs=batch.txt'], io)).not.toBe(0)
    expect(playwright).not.toHaveBeenCalled()
    expect(said).toEqual(['Refused, no test ran: the list file batch.txt does not exist'])
  })

  it('refuses a list file that names no spec, and starts nothing', async () => {
    const { io, playwright, said } = runner({ 'batch.txt': '\n# none yet\n  \n' })
    expect(await runAllowed(['--specs', 'batch.txt'], io)).not.toBe(0)
    expect(playwright).not.toHaveBeenCalled()
    expect(said).toEqual(['Refused, no test ran: the list file batch.txt names no spec'])
  })

  it('refuses a suite with no spec in it, and starts nothing', async () => {
    const { io, playwright } = runner()
    expect(await runAllowed([], { ...io, suiteSpecs: () => [] })).not.toBe(0)
    expect(playwright).not.toHaveBeenCalled()
  })

  it('runs the specs a list file names, as it names them', async () => {
    const { io, playwright, written } = runner({ 'batch.txt': 'ui-buttons.spec.ts\r\n' })
    expect(await runAllowed(['--specs=batch.txt'], io)).toBe(0)
    expect(written).toEqual([['ui-buttons.spec.ts']])
    expect(playwright).toHaveBeenCalledOnce()
  })

  it('refuses a name in the list that is no spec, which would select nothing without a word', async () => {
    const { io, playwright } = runner({ 'batch.txt': 'ui-buttons.spec.ts\nui-button.spec.ts\n' })
    expect(await runAllowed(['--specs=batch.txt'], io)).not.toBe(0)
    expect(playwright).not.toHaveBeenCalled()
  })

  it('says the forms a list file takes when it names no spec, by a name of the suite', async () => {
    const lists = { 'batch.txt': 'tests/sweep/ui-buttons.spec.ts\nui-button\n' }
    const { io, playwright, said } = runner(lists)
    expect(await runAllowed(['--specs=batch.txt'], io)).toBe(2)
    expect(playwright).not.toHaveBeenCalled()
    expect(said).toEqual([
      'Refused, no test ran: no such spec under tests/browser: ' +
        'tests/sweep/ui-buttons.spec.ts, ui-button; a list file names a spec one a line, ' +
        'by its file name, that name without .spec.ts, or a path ending in tests/browser/ ' +
        `and either, such as ${allowed[0]}`,
    ])
  })

  it('runs a spec a list file names by its path or without .spec.ts, once', async () => {
    const lists = {
      'batch.txt': [
        'tests/browser/ui-buttons.spec.ts',
        'web\\tests\\browser\\production-settings',
        './ui-buttons',
        'ui-buttons.spec.ts',
      ].join('\n'),
    }
    const { io, playwright, written } = runner(lists)
    expect(await runAllowed(['--specs=batch.txt'], io)).toBe(0)
    expect(written).toEqual([['ui-buttons.spec.ts', 'production-settings.spec.ts']])
    expect(playwright).toHaveBeenCalledOnce()
  })

  it('takes the value of a Playwright option as the next word as well as after "="', async () => {
    const { io, playwright } = runner()
    const argv = ['--grep', 'a|b', '-g', 'c', '--workers', '4', '--headed', '--retries=1']
    expect(await runAllowed(argv, io)).toBe(0)
    expect(playwright.mock.calls[0]?.[0].slice(3)).toEqual([
      '--grep=a|b',
      '--grep=c',
      '--headed',
      '--retries=1',
      '--workers=4',
    ])
  })

  it('refuses an option with no value, and a word after one that takes none', async () => {
    for (const argv of [['--grep'], ['--grep', '--list'], ['--headed', 'production-settings']]) {
      const { io, playwright, said } = runner()
      expect(await runAllowed(argv, io)).toBe(2)
      expect(playwright).not.toHaveBeenCalled()
      expect(said[0]).toMatch(/^Refused, no test ran: /)
    }
    const dashed = runner()
    expect(await runAllowed(['--grep=-slow'], dashed.io)).toBe(0)
    expect(dashed.playwright.mock.calls[0]?.[0].at(-1)).toBe('--grep=-slow')
  })

  it('refuses a listed spec no project runs, naming it and the rule of each project', async () => {
    const lists = { 'batch.txt': `ui-buttons.spec.ts\n${scratch}\nproduction-settings.spec.ts\n` }
    const { io, playwright, said } = runner(lists, [scratch])
    expect(await runAllowed(['--specs=batch.txt'], io)).toBe(2)
    expect(playwright).not.toHaveBeenCalled()
    expect(said).toEqual([
      `Refused, no test ran: no project of playwright.config.ts runs ${scratch}: ` +
        `harness runs a path matching ${harnessMatch}; ` +
        `production runs a path matching ${productionMatch} but not ${legacyIgnore}`,
    ])
  })

  it('refuses a listed spec a project takes by its pattern and leaves out by its ignore list', async () => {
    const { io, playwright, said } = runner({ 'batch.txt': `${ignored}\n` }, [ignored])
    expect(await runAllowed(['--specs=batch.txt'], io)).toBe(2)
    expect(playwright).not.toHaveBeenCalled()
    expect(said[0]).toContain(`no project of playwright.config.ts runs ${ignored}: `)
  })

  it('runs a list whole when a project runs each of its specs', async () => {
    const lists = { 'batch.txt': 'ui-buttons.spec.ts\nproduction-settings.spec.ts\n' }
    const { io, playwright, written } = runner(lists, [scratch, ignored])
    expect(await runAllowed(['--specs=batch.txt'], io)).toBe(0)
    expect(written).toEqual([['ui-buttons.spec.ts', 'production-settings.spec.ts']])
    expect(playwright).toHaveBeenCalledOnce()
  })

  it('takes the projects from playwright.config.ts itself, as Playwright will load it', async () => {
    vi.stubEnv('VALKAMA_BROWSER_STORE', undefined)
    try {
      const suite = realIo.suiteSpecs()
      const harnessSpec = suite.find(
        (name) => name.startsWith('ui-') && !clipboardSpecs.includes(name),
      )
      expect(harnessSpec).toBeDefined()
      const valid = [
        harnessSpec,
        'production-settings.spec.ts',
        'production-locale.spec.ts',
        clipboardSpec,
      ]
      const lists = { 'scratch.txt': `${scratch}\n`, 'valid.txt': valid.join('\n') }
      const io = {
        ...runner(lists).io,
        configuration: realIo.configuration,
        suiteSpecs: () => [...suite, scratch],
      }

      const refused = { ...io, say: vi.fn() }
      expect(await runAllowed(['--specs=scratch.txt'], refused)).toBe(2)
      const { default: config } = await import('../playwright.config.ts')
      const message = String(refused.say.mock.calls[0]?.[0])
      expect(message).toContain(`runs ${scratch}: `)
      expect(config.projects?.length).toBeGreaterThan(0)
      for (const project of config.projects ?? [])
        expect(message).toContain(
          `${project.name} runs a path matching ${String(project.testMatch)}`,
        )

      const named = runner(lists)
      const real = { ...named.io, configuration: realIo.configuration, suiteSpecs: () => suite }
      expect(
        await runAllowed(['--specs=valid.txt', `--with-clipboard=${clipboardSpec}`], real),
      ).toBe(0)
      expect(named.written).toEqual([valid])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('runs a clipboard spec only when --with-clipboard names it', async () => {
    const lists = { 'batch.txt': `${clipboardSpec}\n` }
    const refused = runner(lists)
    expect(await runAllowed(['--specs=batch.txt'], refused.io)).not.toBe(0)
    expect(refused.playwright).not.toHaveBeenCalled()

    const named = runner(lists)
    expect(
      await runAllowed(['--specs=batch.txt', `--with-clipboard=${clipboardSpec}`], named.io),
    ).toBe(0)
    expect(named.written).toEqual([[clipboardSpec]])

    const whole = runner()
    expect(await runAllowed([`--with-clipboard=${clipboardSpec}`], whole.io)).toBe(0)
    expect(whole.written).toEqual([[...allowed, clipboardSpec]])
  })

  it('lets the configuration select the clipboard specs only when --with-clipboard names one', async () => {
    const plain = runner({ 'batch.txt': 'ui-buttons.spec.ts\n' })
    expect(await runAllowed(['--specs=batch.txt'], plain.io)).toBe(0)
    expect(plain.playwright.mock.calls.map(([, clipboard]) => clipboard)).toEqual([false])

    const named = runner()
    expect(await runAllowed([`--with-clipboard=${clipboardSpec}`], named.io)).toBe(0)
    expect(named.playwright.mock.calls.map(([, clipboard]) => clipboard)).toEqual([true])
  })

  it('runs Playwright with the opt-in set only when asked, whatever the shell held', () => {
    const shell = { PATH: '/bin', [clipboardOptIn]: '1' }
    expect(playwrightEnvironment(shell, false, 'list.txt')).toEqual({
      PATH: '/bin',
      [timedList]: 'list.txt',
    })
    expect(
      playwrightEnvironment({ PATH: '/bin', [timedList]: 'old.txt' }, true, 'list.txt'),
    ).toEqual({ PATH: '/bin', [clipboardOptIn]: '1', [timedList]: 'list.txt' })
  })

  it('names the list it runs to Playwright, which runs the timed project whole', async () => {
    const batch = runner({ 'batch.txt': 'ui-buttons.spec.ts\n' })
    expect(await runAllowed(['--specs=batch.txt'], batch.io)).toBe(0)
    expect(batch.playwright.mock.calls[0]?.[3]).toBe('list.txt')
    expect(batch.playwright.mock.calls[0]?.[0]).toContain('--test-list=list.txt')
  })

  it('runs under a lease sized by the specs it runs, and for --list under none', async () => {
    const whole = runner()
    expect(await runAllowed([], whole.io)).toBe(0)
    // The whole allowed set: the clipboard specs are left out.
    expect(whole.playwright.mock.calls[0]?.[2]).toEqual({ kind: 'browser-small', size: 2, want: 2 })

    const batch = runner({ 'batch.txt': 'ui-buttons.spec.ts\n' })
    expect(await runAllowed(['--specs=batch.txt'], batch.io)).toBe(0)
    expect(batch.playwright.mock.calls[0]?.[2]).toEqual({ kind: 'browser-small', size: 1, want: 1 })

    const listed = runner()
    expect(await runAllowed(['--list'], listed.io)).toBe(0)
    expect(listed.playwright.mock.calls[0]?.[2]).toBeNull()
  })

  it('builds the app before it asks for the lease, and for --list builds nothing', async () => {
    const run = runner()
    expect(await runAllowed([], run.io)).toBe(0)
    expect(run.prepareApp).toHaveBeenCalledOnce()
    expect(run.prepareApp).toHaveBeenCalledBefore(run.playwright)

    const listed = runner()
    expect(await runAllowed(['--list'], listed.io)).toBe(0)
    expect(listed.playwright).toHaveBeenCalledOnce()
    expect(listed.prepareApp).not.toHaveBeenCalled()

    const broken = runner()
    broken.prepareApp.mockResolvedValue(3)
    expect(await runAllowed([], broken.io)).toBe(3)
    expect(broken.playwright).not.toHaveBeenCalled()
    expect(broken.said).toContain('No test ran: the app did not build')
  })

  it('refuses --with-clipboard on a spec that is not a clipboard one', async () => {
    const { io, playwright } = runner()
    expect(await runAllowed(['--with-clipboard=ui-buttons.spec.ts'], io)).not.toBe(0)
    expect(playwright).not.toHaveBeenCalled()
  })

  it('runs every clipboard spec under --with-clipboard=all, and one named without .spec.ts', async () => {
    const every = runner()
    expect(await runAllowed(['--with-clipboard=all'], every.io)).toBe(0)
    expect(every.written).toEqual([[...allowed, ...clipboardSpecs]])
    expect(every.playwright.mock.calls[0]?.[1]).toBe(true)

    const one = runner({ 'batch.txt': `${clipboardSpec}\n` })
    const short = clipboardSpec.replace(/\.spec\.ts$/, '')
    expect(await runAllowed(['--specs', 'batch.txt', '--with-clipboard', short], one.io)).toBe(0)
    expect(one.written).toEqual([[clipboardSpec]])
  })

  it('refuses --with-clipboard with no value, saying it may name all', async () => {
    const { io, playwright, said } = runner()
    expect(await runAllowed(['--with-clipboard'], io)).toBe(2)
    expect(playwright).not.toHaveBeenCalled()
    expect(said[0]).toContain("--with-clipboard needs a clipboard spec's name, or all")
  })

  it('refuses a whole run under a store that does not name its project, before any lease', async () => {
    const { io, playwright, said } = runner({}, [], true)
    expect(await runAllowed([], io)).toBe(2)
    expect(playwright).not.toHaveBeenCalled()
    expect(said).toEqual([
      'Refused, no test ran: VALKAMA_BROWSER_STORE names a store, and under it Playwright runs ' +
        'only the server project without saying so: name it with --project=server',
    ])
  })

  it('runs the whole allowed set without a store, with no project named', async () => {
    const { io, playwright } = runner({}, [], false)
    expect(await runAllowed([], io)).toBe(0)
    expect(playwright).toHaveBeenCalledOnce()
    expect(playwright.mock.calls[0]?.[0]).not.toContain('--project=server')
  })

  it('refuses a run of the suite outside a record before any list or lease, saying how and why', async () => {
    for (const argv of [[], ['--with-clipboard=all'], ['--workers=4']]) {
      const { io, playwright, said, written } = runner({}, many)
      expect(await runAllowed(argv, io)).toBe(2)
      expect(playwright).not.toHaveBeenCalled()
      expect(written).toEqual([])
      expect(said).toHaveLength(1)
      expect(said[0]).toMatch(/^Refused, no test ran: /)
      expect(said[0]).toContain('python ../tests/run_record.py run --out')
      expect(said[0]).toContain('the record chain will not carry its result onto later commits')
    }
  })

  it('runs the same suite as a step run_record records, under a lease of all its specs', async () => {
    const { io, playwright, written } = runner({}, many, false, true)
    expect(await runAllowed([], io)).toBe(0)
    expect(playwright).toHaveBeenCalledOnce()
    expect(written).toEqual([[...allowed, ...many]])
    expect(playwright.mock.calls[0]?.[2]).toEqual({
      kind: 'browser-suite-workers',
      size: 13,
      want: 8,
    })
  })

  it('runs a list of ten specs outside a record, refuses one of eleven, and lists the suite', async () => {
    const lists = { 'ten.txt': many.slice(0, 10).join('\n'), 'eleven.txt': many.join('\n') }
    const ten = runner(lists, many)
    expect(await runAllowed(['--specs=ten.txt'], ten.io)).toBe(0)
    expect(ten.written).toEqual([many.slice(0, 10)])

    const eleven = runner(lists, many)
    expect(await runAllowed(['--specs=eleven.txt'], eleven.io)).toBe(2)
    expect(eleven.playwright).not.toHaveBeenCalled()
    expect(eleven.said[0]).toContain('11 spec files are more than')

    const listed = runner({}, many)
    expect(await runAllowed(['--list'], listed.io)).toBe(0)
    expect(listed.playwright.mock.calls[0]?.[2]).toBeNull()
  })

  it('takes a run as recorded when run_record names its result directory, and only then', () => {
    try {
      vi.stubEnv('VALKAMA_RUN_RECORD', 'tmp/records/head-browser')
      expect(realIo.recorded()).toBe(true)
      vi.stubEnv('VALKAMA_RUN_RECORD', '')
      expect(realIo.recorded()).toBe(false)
      vi.stubEnv('VALKAMA_RUN_RECORD', undefined)
      expect(realIo.recorded()).toBe(false)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('refuses a bare argument, which Playwright would take for a spec name', async () => {
    const { io, playwright } = runner()
    expect(await runAllowed(['production-settings'], io)).not.toBe(0)
    expect(playwright).not.toHaveBeenCalled()
  })

  it('refuses a second Playwright list that would replace the validated list', async () => {
    const { io, playwright, written, said } = runner({ 'batch.txt': allowed.join('\n') })
    expect(await runAllowed(['--specs=batch.txt', '--test-list=another.txt'], io)).toBe(2)
    expect(said[0]).toContain('name the files with --specs=<file>')
    expect(written).toEqual([])
    expect(playwright).not.toHaveBeenCalled()
  })

  it('reads a list file that is not on disk as missing', () => {
    expect(realIo.readList('tests/browser/no-such-list.txt')).toBeNull()
  })

  it('finds the suite on disk, clipboard specs among it', () => {
    expect(realIo.suiteSpecs()).toEqual(expect.arrayContaining([...clipboardSpecs]))
  })

  it('asks the gate for the selected workers and passes its actual allowance to Playwright', async () => {
    expect(
      await realIo.playwright(
        ['--workers=50%'],
        false,
        { kind: 'browser-suite-workers', size: 27, want: 6 },
        'list.txt',
      ),
    ).toBe(0)
    expect(spawnInherited).toHaveBeenCalledTimes(1)
    const [call] = vi.mocked(spawnInherited).mock.calls
    const command = call?.[0] ?? []
    const gate = command.slice(0, command.indexOf('--'))
    expect(gate).toEqual(
      expect.arrayContaining(['run', '--kind=browser-suite-workers', '--size=27', '--want=6']),
    )
    // The gate counts the run by its kind and size, not by CPUs it declares.
    expect(gate.some((word) => word.startsWith('--cpus'))).toBe(false)
    expect(command.filter((option) => option.startsWith('--workers='))).toEqual(['--workers={k}'])
  })

  it('runs Playwright straight, under no lease, for a run that takes none', async () => {
    vi.mocked(spawnInherited).mockClear()
    expect(await realIo.playwright(['--list'], false, null, 'list.txt')).toBe(0)
    const [call] = vi.mocked(spawnInherited).mock.calls
    expect(call?.[0]).toEqual([process.execPath, expect.stringMatching(/cli\.js$/), '--list'])
  })
})
