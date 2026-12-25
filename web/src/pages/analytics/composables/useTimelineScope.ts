/**
 * Whose time the timeline and the waits read: a conversation, or tasks and goals, each chosen by its
 * name from what worked in the period, the most time first. Nobody knows a session's id, and a
 * field that asked for one stood empty over an empty section. The timeline opens on the
 * conversation that worked most, so it always shows something; the waits, which can take the whole
 * period, open on it (`allowAll`).
 *
 * A choice is taken at once, as every choice of the page is: there is no press to confirm it. One
 * the address cannot hold is not taken, and the field says why.
 *
 * Several tasks and goals stand in one field. The server reads a goal with everything under it in
 * either form, so the form of the address (`TimelineScope`) is worked out and never asked.
 */
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { scopeFilters, useSharedUsage } from '@/pages/analytics/composables/useSharedUsage.ts'
import type { UsageScope } from '@/pages/analytics/composables/useSharedUsage.ts'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import { periodBounds, stepOf } from '@/pages/analytics/utils/analyticsPeriod.ts'
import { offeredRows, valueKind } from '@/pages/analytics/utils/usageValues.ts'

import {
  addressFits,
  checkTimelineSelection,
  MAX_TIMELINE_REFERENCES,
} from '@/shared/api/analyticsAddress.ts'
import type {
  AnalyticsView,
  TimelineScope,
  TimelineSelection,
} from '@/shared/api/analyticsAddress.ts'
import type { UsageGroupValue } from '@/shared/api/analyticsApi.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'

/** What a reader chooses among: the whole period, a conversation, or tasks and goals. */
export type ScopeKind = 'all' | 'session' | 'work'

const DIMENSION = { session: 'executor', work: 'work_item' } as const
type Offered = Partial<Record<keyof typeof DIMENSION, UsageGroupValue[] | 'failed'>>

/** The kinds of an item that holds others, whose time is that of everything under it. */
const TREE_KINDS: ReadonlySet<unknown> = new Set(['goal', 'stage'])

const kindOf = (selection: TimelineSelection | undefined, allowAll: boolean): ScopeKind => {
  if (selection) return selection.scope === 'session' ? 'session' : 'work'
  return allowAll ? 'all' : 'session'
}

/** The name a value goes by in the address: a session's id, an item's reference. */
const nameIn = (kind: keyof typeof DIMENSION, value: UsageGroupValue) =>
  kind === 'session' ? value.id : (value.reference ?? null)

export function useTimelineScope(options: {
  allowAll: boolean
  /** Moves each time the page is read again, which reads what is offered again too. */
  refreshes: () => number
  scope: () => UsageScope
  select: (selection?: TimelineSelection) => void
  stateBytes: () => number | undefined
  view: () => AnalyticsView
}) {
  const { t } = useI18n()
  const words = useSpendingWords()
  const shared = useSharedUsage()
  const kind = ref<ScopeKind>(kindOf(options.view().timeline, options.allowAll))
  const refused = ref('')
  const offered = shallowRef<Offered>({})

  watch(
    () => options.view().timeline,
    (selection) => {
      refused.value = ''
      // A choice of none keeps the kind being chosen among, with its field open to choose in.
      if (selection) kind.value = kindOf(selection, options.allowAll)
    },
  )

  watch(
    [kind, () => shared.viewKey(), options.refreshes],
    async ([asked, key], previous, cleanup) => {
      if (key !== previous[1]) offered.value = {}
      if (asked === 'all') return
      const view = options.view()
      const bounds = periodBounds(view, shared.now())
      if (!bounds) return
      const controller = new AbortController()
      cleanup(() => controller.abort())
      const settle = (values: UsageGroupValue[] | 'failed') => {
        if (!controller.signal.aborted) offered.value = { ...offered.value, [asked]: values }
      }
      try {
        const dimension = DIMENSION[asked]
        const usage = await shared.read(
          {
            ...bounds,
            groupBy: [dimension],
            filters: scopeFilters(options.scope()),
            compare: false,
            step: stepOf(view),
          },
          controller.signal,
          'high',
        )
        settle(
          offeredRows(usage).flatMap(({ group }) => {
            const value = group[dimension]
            return value && valueKind(value) === 'category' && nameIn(asked, value) ? [value] : []
          }),
        )
      } catch {
        if (!Array.isArray(offered.value[asked])) settle('failed')
      }
    },
    { immediate: true },
  )

  const values = computed(() => {
    const read = kind.value === 'all' ? [] : offered.value[kind.value]
    return Array.isArray(read) ? read : []
  })
  const choices = computed<ChoiceOption[]>(() => {
    const asked = kind.value
    if (asked === 'all') return []
    return values.value.map((value) => ({
      value: nameIn(asked, value) ?? '',
      label: words.valueLabel(DIMENSION[asked], value),
      runs: words.valueRuns(DIMENSION[asked], value),
      description: words.valueDetail(DIMENSION[asked], value),
    }))
  })
  /** Whose time is on show: the choice in the address, or the conversation that worked most. */
  const shown = computed<TimelineSelection | undefined>(() => {
    const chosen = options.view().timeline
    if (chosen || kind.value !== 'session' || options.allowAll) return chosen
    const first = choices.value[0]
    return first && { scope: 'session', references: [first.value] }
  })
  /** An item an earlier address names by its id goes by its reference, as every choice does. */
  const chosen = computed(() => {
    const selection = shown.value
    if (!selection || kindOf(selection, false) !== kind.value) return []
    if (kind.value === 'session') return selection.references
    return selection.references.map(
      (name) => values.value.find(({ id }) => id === name)?.reference ?? name,
    )
  })
  /** The choices, with one on show that the period's read does not hold under its own words. */
  const listed = computed<ChoiceOption[]>(() => {
    const known = new Set(choices.value.map((choice) => choice.value))
    const missing = chosen.value.filter((name) => !known.has(name))
    return [
      ...choices.value,
      ...missing.map((name) => ({
        value: name,
        label:
          kind.value === 'session'
            ? words.valueLabel('executor', { id: name, unknown: false })
            : name,
      })),
    ]
  })

  function scopeOf(references: readonly string[]): TimelineScope {
    if (kind.value === 'session') return 'session'
    if (references.length !== 1) return 'items'
    const one = values.value.find((value) => value.reference === references[0])
    if (!one) return 'items'
    return TREE_KINDS.has(one.kind) ? 'goal' : 'item'
  }

  function choose(references: readonly string[]) {
    refused.value = ''
    if (references.length === 0) {
      options.select()
      return
    }
    const checked = checkTimelineSelection(scopeOf(references), references)
    if ('error' in checked) return
    const view = { ...options.view(), timeline: checked.selection, timelineMoment: undefined }
    if (addressFits(view, options.stateBytes())) options.select(checked.selection)
    else refused.value = t('analytics.timeline.full')
  }

  function chooseKind(next: ScopeKind) {
    kind.value = next
    refused.value = ''
    if (options.view().timeline) options.select()
  }

  /** What the list says when it shows nothing: no match, no work in the period, or no answer. */
  const emptyLabel = computed(() => {
    if (kind.value === 'all') return ''
    if (values.value.length) return t('analytics.filters.noMatches')
    if (offered.value[kind.value] === 'failed') return t('analytics.timeline.offered.failed')
    return t(`analytics.timeline.offered.${kind.value}`)
  })
  const waiting = computed(() => kind.value !== 'all' && offered.value[kind.value] === undefined)
  /** Why nothing is on show, once it is known that nothing is; null while something is or may be. */
  const vacant = computed(() => {
    if (shown.value || waiting.value || kind.value === 'all') return null
    return choices.value.length ? t('analytics.timeline.choose') : emptyLabel.value
  })

  return {
    choose,
    chooseKind,
    chosen,
    emptyLabel,
    kind,
    listed,
    max: MAX_TIMELINE_REFERENCES,
    refused,
    shown,
    vacant,
    waiting,
  }
}
