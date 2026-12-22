/**
 * What the filter of one dimension offers, each choice under its name: «none» as the read admits
 * it — work on no task, a session's own run, a value nobody can place — except for the role, which
 * every stretch has; the values that spent anything in the period, with the goals and stages over
 * them (`offeredRows`); and a value chosen that the period did not spend, as one a pasted link
 * names, under its id. The field that chooses and the chip that shows a choice name a value from
 * this one list, so the two never call it differently;
 * the field says under a choice what its name leaves out (`valueDetail`), so two sessions of one
 * title or an account named by the owner can be told apart where they are chosen, and under a goal
 * or a stage that the filter takes in its subtasks, as its chip does (`treeName`).
 */
import { useI18n } from 'vue-i18n'

import type { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import type { FilterValues } from '@/pages/analytics/composables/useUsageRead.ts'
import { filterKey, filterValue, valueKey } from '@/pages/analytics/utils/usageValues.ts'

import type { UsageDimension, UsageGroupValue } from '@/shared/api/analyticsApi.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'

/** The kinds of an item that holds others, whose filter admits everything under it. */
const TREE_KINDS: ReadonlySet<unknown> = new Set(['goal', 'stage'])

export function useFilterOptions(words: ReturnType<typeof useSpendingWords>) {
  const { t } = useI18n()

  /** The choices of a dimension's filter, from what the period offers and the keys chosen. */
  function options(
    dimension: UsageDimension,
    read: FilterValues | undefined,
    chosen: readonly string[],
  ): ChoiceOption[] {
    const found = Array.isArray(read)
      ? read.flatMap((row) => {
          const value = row.group[dimension]
          return !value || value.id === null
            ? []
            : [
                {
                  value: valueKey(value),
                  label: words.valueLabel(dimension, value),
                  runs: words.valueRuns(dimension, value),
                  description: TREE_KINDS.has(value.kind)
                    ? t('analytics.filters.withSubtasks')
                    : words.valueDetail(dimension, value),
                },
              ]
        })
      : []
    const none = words.noneLabel(dimension)
    const offered = [...(none === null ? [] : [{ value: filterKey(null), label: none }]), ...found]
    const known = new Set(offered.map((option) => option.value))
    const kept = chosen
      .filter((key) => !known.has(key))
      .map((key) => ({ value: key, label: filterValue(key) ?? key }))
    return [...offered, ...kept]
  }

  /**
   * What a chip calls a goal or a stage, whose filter reads its whole tree, in its two parts:
   * «Goal » and «MAIN-1 with subtasks, including cancelled»; null for any other value.
   */
  function treeName(value: UsageGroupValue) {
    if ((value.kind !== 'goal' && value.kind !== 'stage') || !value.reference) return null
    const kind = t(`analytics.filters.tree.${value.kind}`)
    return {
      lead: `${kind} `,
      value: t('analytics.filters.tree.name', { reference: value.reference }),
    }
  }

  return { options, treeName }
}
