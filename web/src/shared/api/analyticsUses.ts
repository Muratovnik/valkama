/**
 * How often each analytics surface is opened, counted by the server on this machine.
 *
 * A report is worth nothing to the person who opened the surface, so it never stands in
 * their way: it returns at once and is never awaited, and a write that fails is dropped
 * without a word or a retry. The server keeps the day and the kind and nothing else
 * (connection contract, "How often each analytics surface is opened").
 *
 * The counts tell which surfaces a person opens, so a browser that says it is driven
 * (`navigator.webdriver`, as under Playwright or Selenium) reports nothing.
 */

import type { UsageDimension } from '@/shared/api/analyticsApi.ts'
import { secureFetch } from '@/shared/api/secureFetch.ts'

/**
 * What was opened: the page, a task's side panel on it, a miniature, a task's card from one of
 * them, or a section of the page, `by_…` of those that split the spending by a dimension.
 */
export type AnalyticsUseKind =
  | 'page_open'
  | 'panel_open'
  | 'mini_open'
  | 'task_open'
  | 'overview_open'
  | 'token_kind_open'
  | 'quota_five_hour_open'
  | 'quota_week_open'
  | 'pauses_open'
  | 'context_open'
  | 'timeline_open'
  | 'waits_open'
  | 'mcp_activity_open'
  | `by_${UsageDimension}_open`

/** A report is worth nothing late, and must not hold a connection while it waits. */
const REPORT_DEADLINE_MS = 5000

/** Count one use of `kind` on this person's day; never throws, never waits. */
export function reportAnalyticsUse(kind: AnalyticsUseKind): void {
  if (navigator.webdriver) return
  try {
    secureFetch('/api/analytics/uses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // `getTimezoneOffset` counts west of UTC as positive; the server counts east.
      body: JSON.stringify({ kind, utc_offset: -new Date().getTimezoneOffset() }),
      signal: AbortSignal.timeout(REPORT_DEADLINE_MS),
    }).catch(() => {})
  } catch {
    // A report that could not even be started is a count not made, and nothing more.
  }
}
