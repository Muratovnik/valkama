/**
 * Counts each opening of a section of the Analytics page, so that the owner sees which are read.
 *
 * A section is opened as it comes on show, whatever brought it there: the page opened on it, a
 * press on the rail or a card's heading, or Back. On a narrow page the list of sections shows none
 * of them, and the one chosen under it is counted once it takes the list's place. Read again,
 * filtered or resized it stays the same opening, until another section was on show.
 */
import { onMounted, watch } from 'vue'

import type { AnalyticsSection } from '@/shared/api/analyticsAddress.ts'
import { reportAnalyticsUse } from '@/shared/api/analyticsUses.ts'
import type { AnalyticsUseKind } from '@/shared/api/analyticsUses.ts'

const SECTION_USES: Readonly<Record<AnalyticsSection, AnalyticsUseKind>> = {
  overview: 'overview_open',
  token_kind: 'token_kind_open',
  quota_five_hour: 'quota_five_hour_open',
  quota_week: 'quota_week_open',
  pauses: 'pauses_open',
  context_composition: 'context_open',
  timeline: 'timeline_open',
  waits: 'waits_open',
  mcp_activity: 'mcp_activity_open',
  seat: 'by_seat_open',
  account: 'by_account_open',
  project: 'by_project_open',
  work_item: 'by_work_item_open',
  executor: 'by_executor_open',
  role: 'by_role_open',
  launch_class: 'by_launch_class_open',
  model: 'by_model_open',
  effort: 'by_effort_open',
  environment: 'by_environment_open',
}

/** `shown` is the section on show, null while a narrow page shows the list of them instead. */
export function useSectionUses(shown: () => AnalyticsSection | null) {
  let counted: AnalyticsSection | null = null
  // Once mounted, when the page has been measured: until then a phone's counts as wide
  // (`usePanelRoom`), and its list would be counted as the overview behind it.
  onMounted(() => {
    watch(
      shown,
      (section) => {
        if (section === null || section === counted) return
        counted = section
        reportAnalyticsUse(SECTION_USES[section])
      },
      { immediate: true },
    )
  })
}
