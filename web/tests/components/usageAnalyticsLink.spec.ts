/**
 * The way from an item's Agents tab to the Analytics page: a real link whose target, read the way
 * the page reads its own address, is the page's spending filtered to the item over the days its
 * work spans in the browser's own calendar, since the tab's figures cover all of it and the page's
 * own period is this week. The page reads a goal with everything under it, as the tab does, so the
 * link names the goal alone however many items stand under it.
 */
import { describe, expect, it } from 'vitest'

import { DEFAULT_VIEW, readAddress } from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import type { ItemUsage } from '@/shared/api/planningUsageApi.ts'
import { OFFLINE_MODULE_FALLBACK } from '@/shared/api/platformModules.ts'
import {
  parsePlatformRoute,
  resolveManifestRouteAuthority,
  validateManifestRouteState,
} from '@/shared/api/platformRoute.ts'

import { whoUsage } from '../fixtures/usage.ts'
import { mountSummary } from './usageSummaryHost.ts'

/** A moment of August 2026 in the browser's own time: day, hour, minute. */
const at = (day: number, hour: number, minute: number) =>
  new Date(2026, 7, day, hour, minute).toISOString()

/**
 * The fixture's work, standing from half an hour before the midnight that ends 13 August to half
 * an hour after the one that begins 16 August, in the browser's own time: a day read in UTC
 * names another day at one end or the other. The latest end is not the last stretch's.
 */
function tabUsage(overrides: Partial<ItemUsage> = {}): ItemUsage {
  const usage = whoUsage(overrides)
  const times = [
    [at(13, 23, 30), at(14, 2, 0)],
    [at(14, 9, 0), at(16, 0, 30)],
    [at(14, 12, 0), at(14, 13, 0)],
    [at(15, 8, 0), at(15, 9, 0)],
  ]
  return {
    ...usage,
    account_stretches: usage.account_stretches.map((stretch, index) => ({
      ...stretch,
      started_at: times[index][0],
      ended_at: times[index][1],
    })),
  }
}

/** The link's words and the view the page reads from its target, as the app opens it. */
function follow(usage: ItemUsage): { view: AnalyticsView; words: string } {
  const link = mountSummary(usage).get('[data-card-analytics="report"]')
  const route = parsePlatformRoute(new URL(link.attributes('href') ?? '', 'http://localhost'))
  expect(route.module_id).toBe('analytics')
  const analytics = OFFLINE_MODULE_FALLBACK.find((module) => module.module_id === 'analytics')
  if (!analytics) throw new Error('the analytics module is missing')
  expect(resolveManifestRouteAuthority(analytics, route)).toEqual({ status: 'ready' })
  return {
    view: readAddress(validateManifestRouteState(analytics, route.state ?? {})),
    words: link.text(),
  }
}

/** The link names its section, the breakdown by task, and does not leave it to the default. */
const filteredTo = (items: string[]): AnalyticsView => ({
  ...DEFAULT_VIEW,
  by: 'work_item',
  open: true,
  period: 'custom',
  from: '2026-08-13',
  to: '2026-08-16',
  filters: { work_item: items },
})

describe('the way to Analytics', () => {
  it('opens the page filtered to an item without children, over the days its work spans', () => {
    const usage = tabUsage()
    expect(follow(usage)).toEqual({
      view: filteredTo([usage.work_item_id]),
      words: 'Usage',
    })
  })

  it('follows the item the tab reads', () => {
    const other = '7d3e9a10-0000-4000-8000-0000000000ff'
    const usage = tabUsage({ work_item_id: other })
    expect(
      follow({ ...usage, by_item: [{ ...usage.by_item[0], work_item_id: other }] }).view,
    ).toEqual(filteredTo([other]))
  })

  it('keeps the page’s own period for an item whose read holds no stretch of work', () => {
    const usage = whoUsage({ account_stretches: [] })
    expect(follow(usage).view).toEqual({
      ...DEFAULT_VIEW,
      by: 'work_item',
      open: true,
      filters: { work_item: [usage.work_item_id] },
    })
  })

  it('names a goal alone, whose filter takes in what stands under it', () => {
    const usage = tabUsage({ scope: 'tree' })
    const [own] = usage.by_item
    const children = Array.from({ length: 9 }, (_, index) => ({
      ...own,
      work_item_id: `7d3e9a10-0000-4000-8000-${String(index).padStart(12, '0')}`,
      reference: `MAIN-${100 + index}`,
    }))
    expect(follow({ ...usage, by_item: [own, ...children] })).toEqual({
      view: filteredTo([usage.work_item_id]),
      words: 'Usage',
    })
  })
})
