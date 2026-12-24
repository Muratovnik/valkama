/**
 * The Analytics double refuses, before a page opens, records the page would refuse: the specs hand
 * it records of their own, which `browserRecords.test.ts` does not see.
 */
import type { Page } from '@playwright/test'
import { describe, expect, it, vi } from 'vitest'

import { serve, serveQuota } from './browser/analyticsPage.ts'
import { serveLive } from './browser/liveDouble.ts'
import { routedPage } from './browser/routeDriver.ts'
import { NOW, WORLD } from './browser/served/analyticsWorld.ts'
import type { TimedStretch } from './fixtures/analytics.ts'
import { quotaAt } from './fixtures/quota.ts'

// The doubles assert with Playwright's `expect` only once a browser runs them.
vi.mock('@playwright/test', () => ({ expect: vi.fn() }))

/** A page that routes and whose clock is set. */
const paged = () =>
  Object.assign(routedPage().page, { clock: { setSystemTime: () => Promise.resolve() } }) as Page

const [stretch] = WORLD
if (!stretch) throw new Error('the double holds work')

/** Work whose time is no whole count: the page refuses the figure. */
const BROKEN: TimedStretch[] = [{ ...stretch, spend: { ...stretch.spend, tokens: -1 } }]

describe('the Analytics double', () => {
  it('refuses work the page would refuse, by the record and the rule', async () => {
    const refused =
      /the page refuses what is served:\n.*serve\(\): GET \/api\/analytics\/usage.*tokens/u
    await expect(serve(paged(), BROKEN)).rejects.toThrow(refused)
    await expect(serve(paged(), WORLD)).resolves.toBeDefined()
    await expect(serveLive(paged(), BROKEN)).rejects.toThrow(/serveLive\(\).*tokens/u)
    await expect(serveLive(paged(), WORLD)).resolves.toBeDefined()
  })

  it('refuses a quota the page would refuse', async () => {
    const quota = quotaAt(NOW)
    await expect(serveQuota(paged(), quota)).resolves.toBeUndefined()
    const broken = { ...quota, fresh_for_seconds: 0 }
    await expect(serveQuota(paged(), broken)).rejects.toThrow(/serveQuota\(\).*fresh_for_seconds/u)
  })
})
