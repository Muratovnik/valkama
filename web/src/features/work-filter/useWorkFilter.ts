/**
 * The Work filter on the shared filter field (`FacetFilter`) and its panel (`FilterGroup`): what
 * they are over (`workFilterSource`), their words, and what a pick or a choice does to the one
 * model, `WorkFilter`.
 *
 * A chip clicked on a tile and a value picked from the menu produce the same `WorkFilterToken`,
 * so a filter reads the same whichever way it was built. The text is the filter's own, narrowing
 * the work by reference and title as it narrows the menu, and the menu's last row hands it to the
 * search over every project, the one thing this filter cannot do.
 *
 * In the panel a value has three states, each a press after the last: what the work must carry,
 * what it must not, and neither (`turn`). A condition that is no value goes in and out.
 */
import { computed } from 'vue'
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  labelsMatchOf,
  tokenOfKey,
  workFilterSource,
} from '@/features/work-filter/filterOptions.ts'
import type { WorkFilterRow } from '@/features/work-filter/filterOptions.ts'

import {
  filterTokens,
  hasToken,
  negateToken,
  setLabelsMatch,
  toggleToken,
} from '@/entities/work-item/utils/workFilter.ts'
import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'

export function useWorkFilter(input: {
  filter: Ref<WorkFilter>
  /** The states the workflow has, by category: what the state facet offers. */
  categories: () => readonly NonNullable<WorkItemBrief['state']>['category'][]
  /** The work the bar counts, whose labels and holders the menu offers. */
  items: () => readonly WorkItemBrief[]
  /** That work is still being read. */
  reading?: () => boolean
}) {
  const { locale, t } = useI18n()
  const { filter } = input

  const source = workFilterSource({
    ...input,
    filter: () => filter.value,
    locale: () => locale.value,
    t,
  })
  /** What the field and its menu say of themselves. */
  const field = computed(() => ({
    clearLabel: t('workItem.filter.clearText'),
    label: t('workItem.filter.label'),
    menuLabel: t('workItem.filter.menuLabel'),
    placeholder: t('workItem.filter.placeholder'),
    shortPlaceholder: t('workItem.filter.placeholderSearch'),
    words: {
      facets: t('workItem.filter.facets'),
      back: (facet: string) => t('workItem.filter.back', { facet }),
      find: {
        group: t('workItem.filter.everywhere.group'),
        row: (text: string) => t('workItem.filter.everywhere.row', { text }),
      },
    },
  }))

  const text = computed({
    get: () => filter.value.text,
    set: (next: string) => {
      filter.value = { ...filter.value, text: next }
    },
  })

  /** A value goes in, or out if it was in, with the text the pick leaves, in one change. */
  function pick(key: string, facet: string | null, left: string) {
    const token = tokenOfKey(key, facet, filter.value)
    if (token) filter.value = { ...toggleToken(filter.value, token), text: left }
  }

  /** How the labels picked combine; the text stays. */
  function choose(key: string) {
    const match = labelsMatchOf(key)
    if (match) filter.value = setLabelsMatch(filter.value, match)
  }

  /** The next of a value's three states: chosen, shut out, neither. */
  function turn(key: string, facet: string | null) {
    const token = tokenOfKey(key, facet, filter.value)
    if (!token) return
    const chosen = 'value' in token && hasToken(filter.value, token)
    filter.value = chosen ? negateToken(filter.value, token) : toggleToken(filter.value, token)
  }

  /** What the next press on a chosen value of the panel does, which its chip cannot show. */
  const turnHint = (row: WorkFilterRow) => {
    if (!row.selected) return undefined
    return t(`workItem.filter.${row.icon === 'close' ? 'pressOut' : 'pressExclude'}`)
  }

  return {
    choose,
    field,
    pick,
    source,
    text,
    turn,
    turnHint,
    /** How many filters are on, the text apart. */
    count: computed(() => filterTokens(filter.value).length),
  }
}
