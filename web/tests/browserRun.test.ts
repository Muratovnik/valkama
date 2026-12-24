/**
 * The check a browser run makes before its first spec: the app port has to serve the
 * bundle the run has prepared. A preview left on another directory, or a build step
 * that no longer runs, would otherwise test an old bundle and pass.
 */

import { createServer } from 'node:net'

import { describe, expect, it } from 'vitest'

import {
  harnessPortFor,
  harnessPorts,
  portVariable,
  reserveBrowserPorts,
  settleHarnessPort,
} from './browser/browserPorts.ts'
import { staleAppReason } from './browser/browserRun.ts'

const page = '<script type="module" src="/assets/index-Bx81fQ2a.js"></script>'
const runStartedAt = 1_000_000

describe('the browser ports', () => {
  it('keeps the explicit harness port', async () => {
    expect(harnessPortFor({ [portVariable]: '9530' })).toBe(9530)
    expect(await settleHarnessPort({ [portVariable]: '9530' })).toBe(9530)
  })

  it('gives direct runs that name no port a pair each and names it to what they start', async () => {
    const first: NodeJS.ProcessEnv = {}
    const second: NodeJS.ProcessEnv = {}

    const ports = [await settleHarnessPort(first), await settleHarnessPort(second)] as const

    expect(Math.abs(ports[0] - ports[1])).toBeGreaterThan(1)
    expect([first[portVariable], second[portVariable]]).toEqual(ports.map(String))
    // A server or a worker of the first run reads its port instead of picking another.
    expect(await settleHarnessPort({ ...first })).toBe(ports[0])
  })

  it('offers no run a port that a browser refuses to open', () => {
    const served = harnessPorts.flatMap((port) => [port, port + 1])
    // The pairs around the refused port are offered, so the range did reach it.
    expect(served).toEqual(expect.arrayContaining([4174, 4187, 4192]))
    expect(served).not.toContain(4190)
  })

  it('gives concurrent automatic runs distinct free pairs and skips an occupied app port', async () => {
    const first = await reserveBrowserPorts()
    if (!first) throw new Error('test needs a browser port pair')
    const app = createServer()
    try {
      const second = await reserveBrowserPorts()
      if (!second) throw new Error('test needs a second browser port pair')
      try {
        expect(Math.abs(first.port - second.port)).toBeGreaterThan(1)
        await new Promise<void>((ready, fail) => {
          app.once('error', fail)
          app.listen(first.port + 1, '127.0.0.1', ready)
        })
      } finally {
        await second.lease[Symbol.asyncDispose]()
        await first.lease[Symbol.asyncDispose]()
      }

      const next = await reserveBrowserPorts()
      if (!next) throw new Error('test needs a browser port pair beside the incumbent')
      try {
        expect(next.port).not.toBe(first.port)
      } finally {
        await next.lease[Symbol.asyncDispose]()
      }
    } finally {
      if (first.lease.listening) await first.lease[Symbol.asyncDispose]()
      if (app.listening) await app[Symbol.asyncDispose]()
    }
  })
})

describe('the app a browser run serves', () => {
  it('passes when the port serves the page verified after the run started', () => {
    expect(
      staleAppReason(page, { html: page, writtenAt: runStartedAt + 1 }, runStartedAt),
    ).toBeNull()
  })

  it('knows the page under the digest the real server writes in it, and only that page', () => {
    const marked = `<meta content="__VALKAMA_STATIC_SHA256__">${page}`
    const prepared = { html: marked, writtenAt: runStartedAt + 1 }
    const served = marked.replace('__VALKAMA_STATIC_SHA256__', '0a'.repeat(32))

    expect(staleAppReason(served, prepared, runStartedAt)).toBeNull()
    expect(staleAppReason(served.replace('Bx81', 'C4kq'), prepared, runStartedAt)).toMatch(
      /serves a different/,
    )
  })

  it('refuses a page another build wrote, even one this run also built', () => {
    const other = '<script type="module" src="/assets/index-C4kq0e1P.js"></script>'
    expect(
      staleAppReason(other, { html: page, writtenAt: runStartedAt + 1 }, runStartedAt),
    ).toMatch(/serves a different index\.html/)
  })

  it('refuses a receipt left by an earlier run, even when the port serves that page', () => {
    expect(staleAppReason(page, { html: page, writtenAt: runStartedAt - 1 }, runStartedAt)).toMatch(
      /written before this run started/,
    )
  })
})
