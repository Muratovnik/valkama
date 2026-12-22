/**
 * The ways from an item's Agents tab to the same work on the Analytics page: its spending and its
 * timeline. The tab's figures cover the item alone, or a goal's whole tree, over all the time
 * that work took. The page's filter by a goal reads the same tree, so the link names the item and
 * sets the period to the days from the first of that work to the last, and the page adds up to
 * what the tab says.
 *
 * The link names its section, the breakdown by task, and opens it: the page's default is its
 * overview, and on a phone the list of its sections.
 */
import {
  analyticsPageAddress,
  DEFAULT_VIEW,
  timelineDays,
  timelinePageAddress,
} from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import type { ItemUsage } from '@/shared/api/planningUsageApi.ts'

/** The days the tab's work spans, in the browser's calendar; the page's own period for no work. */
function spanned(
  stretches: ItemUsage['account_stretches'],
): Pick<AnalyticsView, 'from' | 'period' | 'to'> | undefined {
  if (!stretches.length) return undefined
  const first = Math.min(...stretches.map((stretch) => Date.parse(stretch.started_at)))
  const last = Math.max(...stretches.map((stretch) => Date.parse(stretch.ended_at)))
  return Number.isFinite(first) && Number.isFinite(last)
    ? timelineDays(new Date(first).toISOString(), new Date(last).toISOString())
    : undefined
}

export function itemTimelineLink(
  reference: string,
  scope: 'item' | 'goal',
  usage?: Pick<ItemUsage, 'account_stretches'> | null,
): string {
  return timelinePageAddress(
    { scope, references: [reference] },
    usage ? spanned(usage.account_stretches) : undefined,
  )
}

export function itemAnalyticsLink(
  workItemId: string,
  usage?: Pick<ItemUsage, 'account_stretches'> | null,
): string {
  return analyticsPageAddress({
    ...DEFAULT_VIEW,
    ...(usage ? spanned(usage.account_stretches) : undefined),
    by: 'work_item',
    open: true,
    filters: { work_item: [workItemId] },
  })
}
