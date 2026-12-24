import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { browserBundle, bundleCache, treeDigest } from './browser/browserBundle.ts'

function fixture() {
  const web = mkdtempSync(join(realpathSync(tmpdir()), 'valkama-browser-bundle-'))
  onTestFinished(() => rmSync(web, { recursive: true, force: true }))
  const source = join(web, 'source.js')
  writeFileSync(source, 'old')
  const inputs = () => treeDigest([source])
  const build = vi.fn((output: string) => {
    writeFileSync(join(output, 'index.html'), 'test page')
    writeFileSync(join(output, 'script.js'), 'test script')
    return Promise.resolve()
  })
  return { web, source, inputs, build }
}

describe('the browser build cache', () => {
  it('reuses unchanged inputs and prepares a different bundle after a source edit', async () => {
    const { web, source, inputs, build } = fixture()
    const first = await browserBundle(web, inputs, build)
    expect(first.reused).toBe(false)
    writeFileSync(join(web, 'only-a-test.spec.ts'), 'test change')
    expect(await browserBundle(web, inputs, build)).toEqual({
      directory: first.directory,
      reused: true,
    })
    expect(build).toHaveBeenCalledOnce()

    writeFileSync(source, 'new')
    const next = await browserBundle(web, inputs, build)
    expect(next.reused).toBe(false)
    expect(next.directory).not.toBe(first.directory)
    expect(build).toHaveBeenCalledTimes(2)
  })

  it('rebuilds when a cached asset changes even if the entry page is intact', async () => {
    const { web, inputs, build } = fixture()
    const first = await browserBundle(web, inputs, build)
    writeFileSync(join(first.directory, 'script.js'), 'tampered asset')

    const next = await browserBundle(web, inputs, build)
    expect(next.reused).toBe(false)
    expect(next.directory).not.toBe(first.directory)
    expect(await browserBundle(web, inputs, build)).toEqual({
      directory: next.directory,
      reused: true,
    })
    expect(build).toHaveBeenCalledTimes(2)
  })

  it('serves its own build when a run beside it published the same inputs first', async () => {
    const { web, inputs, build } = fixture()
    const cache = join(realpathSync(web), bundleCache)
    const pointer = join(cache, `${inputs()}.txt`)
    const beside = async (output: string) => {
      await build(output)
      // A directory cannot be replaced by a file on any system, as a file being read on Windows.
      mkdirSync(pointer)
    }

    const { directory, reused } = await browserBundle(web, inputs, beside)

    expect(reused).toBe(false)
    expect(readdirSync(directory)).toContain('index.html')
    expect(readdirSync(cache).toSorted()).toEqual(
      [basename(directory), basename(pointer)].toSorted(),
    )
  })

  it('does not publish a build if its inputs change while it runs', async () => {
    const { web, source, inputs, build } = fixture()
    const changing = (output: string) => {
      writeFileSync(source, 'changed during the build')
      return build(output)
    }
    await expect(browserBundle(web, inputs, changing)).rejects.toThrow('inputs changed')
    const next = await browserBundle(web, inputs, build)
    expect(next.reused).toBe(false)
    expect(build).toHaveBeenCalledTimes(2)
  })
})
