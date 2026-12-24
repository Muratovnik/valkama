import type { PlanningViewMode } from '@/pages/planning/PlanningWorkspace.vue'

import type { WaitForm } from '@/shared/ui/wait/waitForms.ts'

/** What each view of a space is drawn as while the space is read. */
export const WAIT_OF_VIEW: Readonly<Record<PlanningViewMode, WaitForm>> = {
  kanban: 'board',
  list: 'tasks',
  graph: 'graph',
}
