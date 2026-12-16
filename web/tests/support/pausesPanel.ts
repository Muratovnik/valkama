/**
 * The world the pauses section's specs read the page against, and what they read off its panel:
 * one task's hour of work on the day before `PAUSES_NOW`, and the headings of the environments the
 * panel draws a table for, each block by its `data-environment` hook.
 */
import type { VueWrapper } from '@vue/test-utils'

import { serveUsage, task, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'

export const PAUSES_NOW = new Date(2026, 10, 11, 14, 30)

const WORLD: TimedStretch[] = [
  {
    at: new Date(2026, 10, 10, 10),
    group: { work_item: task(1, 'One'), model: value('model-a') },
    spend: { seconds: 3600, tokens: 1000, cost: 1 },
  },
]

/** The page's usage read over that world. */
export const pausesUsage = (query: URLSearchParams) => serveUsage(WORLD, query)

/** The headings of the environments the panel draws, in its order. */
export const environments = (page: VueWrapper) =>
  page.findAll('[data-environment]').map((block) => block.find('.level-heading').text())
