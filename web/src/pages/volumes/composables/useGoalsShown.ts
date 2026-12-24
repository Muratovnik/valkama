/**
 * Which goals of the read the tree lists: those still open, those that came to a close in the
 * period, or both. It opens on the open ones, the goals there is something to do about, which stood
 * among the done ones in a list by number. With none open it opens on all.
 *
 * A goal's stages stand under it whatever their own standing, so a stage done in an open goal
 * keeps its row. A goal asked for by name that the list on show leaves out is brought in by the
 * list of all (`include`).
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { VolumesGoal } from '@/shared/api/volumesReadApi.ts'

const LISTS = ['open', 'closed', 'all'] as const
type List = (typeof LISTS)[number]

export function useGoalsShown(goals: () => readonly VolumesGoal[]) {
  const { n, t } = useI18n()
  const listed = computed<Record<List, readonly VolumesGoal[]>>(() => ({
    open: goals().filter((goal) => goal.open),
    closed: goals().filter((goal) => !goal.open),
    all: goals(),
  }))
  const chosen = ref<List | null>(null)
  const list = computed<List>({
    get: () => chosen.value ?? (listed.value.open.length ? 'open' : 'all'),
    set: (value) => {
      chosen.value = value
    },
  })
  const options = computed(() =>
    LISTS.map((value) => ({
      value,
      label: t(`volumes.goals.lists.${value}`, { count: n(listed.value[value].length) }),
    })),
  )
  const holds = (goal: VolumesGoal, id: string): boolean =>
    goal.work_item_id === id || goal.children.some((child) => holds(child, id))

  /** Lists the goal or stage `id`, changing the list only where the one on show leaves it out. */
  function include(id: string) {
    if (listed.value[list.value].some((goal) => holds(goal, id))) return
    if (goals().some((goal) => holds(goal, id))) list.value = 'all'
  }

  return { include, list, options, shown: computed(() => listed.value[list.value]) }
}
