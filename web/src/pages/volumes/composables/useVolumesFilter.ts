import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { goalLines } from '@/pages/volumes/composables/useGoalTree.ts'
import { taskFilter } from '@/pages/volumes/utils/volumesView.ts'
import type { VolumesView } from '@/pages/volumes/utils/volumesView.ts'

import { TASK_KINDS } from '@/shared/api/volumesReadApi.ts'
import type { Volumes } from '@/shared/api/volumesReadApi.ts'
import { collatorOf } from '@/shared/lib/collator.ts'
import type { OptionRow } from '@/shared/ui/choiceControls.ts'
import type { FacetChip } from '@/shared/ui/FacetFilterChips.vue'
import type { FacetSource } from '@/shared/ui/facetMenu.ts'
import { useFilterDraft } from '@/shared/ui/useFilterDraft.ts'

type Tasks = Pick<VolumesView, 'kinds' | 'labels'>

/** The facet whose rows are the goals of the read: a pick goes to one rather than filters by it. */
const GOAL = 'goal'

/**
 * The filter of the page's tasks, and its field, which finds a goal as well. The server accepts
 * any of the chosen task kinds and requires every selected label. A goal is found by its number or
 * a word of its title among the goals and stages the read holds; it is no value of the filter.
 */
export function useVolumesFilter(options: {
  change: (next: Tasks) => void
  /** A goal or stage picked in the field, by its work item id. */
  findGoal: (id: string) => void
  scope: () => string
  shown: () => Volumes | null
  view: () => VolumesView
}) {
  const { locale, t } = useI18n()
  const field = useTemplateRef<{ takeFocus: () => void }>('field')
  const row = useTemplateRef<{ focusLast: () => boolean }>('row')
  const text = ref('')
  const refused = ref('')
  const labels = ref<string[]>([])
  const tasks = computed(() => {
    const { kinds, labels } = options.view()
    return { kinds, labels }
  })
  const panel = useFilterDraft(() => tasks.value, options.scope, options.change)
  const current = computed(() => (panel.open.value ? panel.draft.value : tasks.value))
  watch(panel.open, () => {
    refused.value = ''
  })

  // The filtered reply only names labels on matching tasks. Keep the other choices
  // available until the scope changes or a new complete reply replaces them.
  watch(options.scope, () => {
    labels.value = []
    text.value = ''
    refused.value = ''
  })
  watch(
    options.shown,
    (data) => {
      if (!data) return
      const found = new Set<string>(
        tasks.value.kinds.length || tasks.value.labels.length ? labels.value : [],
      )
      // Category counts include tasks whose goal and stage rows have no individual
      // labels. Estimates can also name completed tasks from earlier periods.
      for (const label of data.counts.task_labels) found.add(label)
      for (const item of data.estimates.rows) {
        if (item.label) found.add(item.label)
      }
      labels.value = [...found]
    },
    { immediate: true },
  )

  const kindName = (kind: string) => t(`workItem.kind.${kind}`)
  const title = (facet: string) => t(`volumes.filter.${facet}`)
  const values = computed(() => {
    const { kinds, labels: chosen } = current.value
    const names = [...new Set([...labels.value, ...chosen])].sort(collatorOf(locale.value).compare)
    return {
      kind: TASK_KINDS.map((value) => ({
        key: `kind:${value}`,
        text: kindName(value),
        selected: kinds.includes(value),
        value,
      })),
      label: names.map((value) => ({
        key: `label:${value}`,
        text: value,
        selected: chosen.includes(value),
        value,
      })),
    }
  })
  /** The filter's own facets, which the filter panel offers. */
  const facets: FacetSource<OptionRow> = {
    facets: () => ['kind', 'label'].map((id) => ({ id, name: title(id) })),
    values: (id) => {
      const rows = id === 'kind' ? values.value.kind : values.value.label
      return { rows, note: rows.length ? undefined : t('volumes.filter.empty') }
    },
  }
  const goals = computed(() =>
    goalLines(options.shown()?.goals ?? []).map(({ goal }) => ({
      key: `${GOAL}:${goal.work_item_id}`,
      text: `${goal.reference} ${goal.title}`,
      icon: 'search',
    })),
  )
  const goalValues = () => ({
    rows: goals.value,
    note: goals.value.length ? undefined : t('volumes.goals.noGoals'),
  })
  /** What the field searches: the filter's facets, and the goals after them. */
  const source: FacetSource<OptionRow> = {
    facets: () => [...facets.facets(), { id: GOAL, name: t('volumes.filter.goal') }],
    values: (id) => {
      const { rows, note } = id === GOAL ? goalValues() : facets.values(id)
      // «No labels» is no answer to a text that looked for a goal: a search says it found nothing.
      return { rows, note: text.value.trim() ? undefined : note }
    },
  }
  const words = computed(() => ({
    facets: t('workItem.filter.facets'),
    back: (facet: string) => t('workItem.filter.back', { facet }),
    noMatch: t('volumes.filter.noMatch'),
  }))
  const chips = computed<FacetChip[]>(() => {
    const result: FacetChip[] = []
    for (const id of ['kind', 'label'] as const) {
      const selected = id === 'kind' ? tasks.value.kinds : tasks.value.labels
      for (const [index, value] of selected.entries()) {
        const name = `${title(id)}: ${id === 'kind' ? kindName(value) : value}`
        result.push({
          key: `${id}:${value}`,
          name,
          removeName: t('workItem.filter.remove', { name }),
          join: id === 'label' && index ? t('workItem.filter.labelsMatch.all.join') : undefined,
        })
      }
    }
    return result
  })
  function pick(key: string) {
    if (goals.value.some((goal) => goal.key === key)) {
      text.value = ''
      options.findGoal(key.slice(GOAL.length + 1))
      return
    }
    const kind = values.value.kind.find((one) => one.key === key)
    const label = values.value.label.find((one) => one.key === key)
    if (!kind && !label) return
    const next = { ...current.value }
    if (kind)
      next.kinds = kind.selected
        ? next.kinds.filter((one) => one !== kind.value)
        : [...next.kinds, kind.value]
    if (label)
      next.labels = label.selected
        ? next.labels.filter((one) => one !== label.value)
        : [...next.labels, label.value]
    if (!taskFilter(next).complete) {
      refused.value = t('volumes.filter.full')
      return
    }
    refused.value = ''
    if (panel.open.value) {
      panel.draft.value = next
      return
    }
    text.value = ''
    if (!next.kinds.length && !next.labels.length) field.value?.takeFocus()
    options.change(next)
  }
  function takeOutLast() {
    const last = chips.value.at(-1)
    if (last) pick(last.key)
  }
  const draftEmpty = computed(
    () => !panel.draft.value.kinds.length && !panel.draft.value.labels.length,
  )
  /** Every filter out of the panel's draft, which Apply then writes. */
  function resetDraft() {
    refused.value = ''
    panel.draft.value = { kinds: [], labels: [] }
  }
  function clear() {
    refused.value = ''
    text.value = ''
    options.change({ kinds: [], labels: [] })
    field.value?.takeFocus()
  }
  return {
    chips,
    clear,
    draftEmpty,
    facets,
    field,
    panel,
    pick,
    refused,
    resetDraft,
    row,
    source,
    takeOutLast,
    tasks,
    text,
    words,
  }
}
