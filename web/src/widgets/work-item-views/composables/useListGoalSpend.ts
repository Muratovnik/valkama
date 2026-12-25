/**
 * What a goal's or a stage's row of the list spent, under its title: the number of the Volumes
 * page's row for it, without the cancelled, in that page's words (`useGoalSpendWords`), so a goal
 * reads the same in both places. The total with the cancelled is in its hint, as it is there. A
 * figure the read has no data for is «—», its hint saying why.
 *
 * The rows are read in one `goal-volumes` read for the goals and stages the list draws, never
 * one per row; a list that draws more as it scrolls asks for the new ones only, and the list's
 * work changing reads the drawn ones again (`useGoalVolumes`). A row without its numbers yet
 * keeps their line out of sight, so the rows under it do not move as they come, and one whose read
 * failed prints none: the list never waits on a figure.
 *
 * The line is drawn from the list's own render as plain elements, as the lines over it are
 * (`listUnderTitle.ts`): `data-part` is `spend`, or `spend-wait` while the line is out of sight, and
 * `data-spend` is on its number. Its words reach the list's find after those lines, as they are
 * drawn.
 */
import { computed, h, withDirectives } from 'vue'
import type { Ref, VNode } from 'vue'
import { useI18n } from 'vue-i18n'

import { PARTS, useGoalSpendWords } from '@/entities/work-item/composables/useGoalSpendWords.ts'
import { useGoalVolumes } from '@/entities/work-item/composables/useGoalVolumes.ts'
import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import { timelinePageAddress } from '@/shared/api/analyticsAddress.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import ScreenLink from '@/shared/ui/ScreenLink.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import type { ListEntry } from '@/shared/ui/useWindowRows.ts'

export function useListGoalSpend(
  list: {
    /** What says the list's work changed. */
    readonly items: readonly WorkItemBrief[]
    /** Whether the list's work is in the store the read answers for. */
    readonly goalVolumes?: boolean
  },
  /** The entries the list draws. */
  entries: Readonly<Ref<readonly ListEntry<WorkItemBrief>[]>>,
  /** Tells a group's row from a card's. */
  tree: { isGroup: (item: WorkItemBrief) => boolean },
) {
  const { t } = useI18n()
  const words = useGoalSpendWords()

  const isGoal = (item: WorkItemBrief) => !tree.isGroup(item) && WORK_ITEM_TREE.isContainer(item)
  const { rows, waits } = useGoalVolumes({
    enabled: () => list.goalVolumes ?? false,
    ids: () =>
      entries.value.flatMap((entry) =>
        entry.kind === 'row' && isGoal(entry.row) ? [entry.row.work_item_id] : [],
      ),
    news: () => list.items,
  })

  const rowOf = (item: WorkItemBrief) =>
    isGoal(item) ? rows.value.get(item.work_item_id) : undefined
  const awaited = (item: WorkItemBrief) => isGoal(item) && waits(item.work_item_id)
  const said = (figure: string) => `${t('volumes.goals.spent')} ${figure}`
  /** A goal of some hours: as wide as most, so the unseen line wraps where the read one will. */
  const typical = computed(() => `${words.span(30_000)}${PARTS}${words.tokenAmount(6_500_000)}`)

  /** The row's line of what it spent, the same line out of sight while it is read, or nothing. */
  function line(item: WorkItemBrief): VNode | null {
    const row = rowOf(item)
    if (!row && !awaited(item)) return null
    const figure = row ? words.inLine(row) : null
    const hint = figure?.hint || undefined
    const number = h(
      'span',
      { 'class': 'list-fact', 'data-spend': figure && 'spent', 'aria-description': hint },
      said(figure?.text ?? typical.value),
    )
    return h(
      'span',
      {
        'class': ['list-facts', { 'list-facts-awaited': !row }],
        'data-part': row ? 'spend' : 'spend-wait',
      },
      [
        withDirectives(number, [[vTooltip, hint, undefined, { detail: true }]]),
        h(
          ScreenLink,
          { href: timelinePageAddress({ scope: 'goal', references: [item.work_item_id] }) },
          () => t('analytics.timeline.section'),
        ),
      ],
    )
  }

  /** The line's words, for the list's find. */
  const wordsOf = (item: WorkItemBrief): string[] => {
    const row = rowOf(item)
    return row ? [said(words.inLine(row).text), t('analytics.timeline.section')] : []
  }

  /** What a row's line depends on, for its memo. */
  const memoOf = (item: WorkItemBrief) => rowOf(item) ?? awaited(item)

  return { line, memoOf, wordsOf }
}
