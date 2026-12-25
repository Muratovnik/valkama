<script setup lang="ts">
/**
 * Every space's work, searched from anywhere, a result opened by Enter.
 *
 * A result row prints the facets the registry gives the finder: the priority
 * when it asks for attention, the kind when it is not a plain task, the
 * reference, the title, then the state's dot and name and the space. The
 * marks are read, not pressed: a row opens its item, and the finder filters
 * nothing. A result from a server that does not send them reads as before.
 */
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useTimeoutFn } from '@vueuse/core'

import FacetMarks from '@/entities/work-item/components/FacetMarks.vue'
import { useWorkItemCopy } from '@/entities/work-item/composables/useWorkItemCopy.ts'
import type { FacetSubject } from '@/entities/work-item/utils/facets.ts'
import { WORK_COMMANDS } from '@/entities/work-item/utils/workCommands.ts'

import { searchGlobalPlanningWorkItems } from '@/shared/api/planningGlobalSearchApi.ts'
import type { GlobalPlanningSearch } from '@/shared/api/planningGlobalSearchApi.ts'
import { WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import { skippedSourceReason } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { ModuleId, ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { typedFailure } from '@/shared/api/typedFailure.ts'
import { excerptWords } from '@/shared/lib/excerptWords.ts'
import { distinguishedSpaceName } from '@/shared/lib/spaceNames.ts'
import type { SpaceName } from '@/shared/lib/spaceNames.ts'
import { holdsTerm, termOf } from '@/shared/lib/textFold.ts'
import { titleRuns } from '@/shared/lib/titleRuns.ts'
import { useStandingName } from '@/shared/lib/useStateName.ts'
import CommandList from '@/shared/ui/CommandList.vue'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import VButton from '@/shared/ui/VButton.vue'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    createPlace?: string
    current?: PlanningTarget | null
    modules?: readonly Pick<ModuleManifest, 'module_id' | 'title_key'>[]
    /** The spaces the app already lists, so a result can name its space. */
    spaces?: readonly SpaceName[]
    /** Text to search for as it opens, handed over by another search; blank keeps the last one. */
    text?: string
  }>(),
  { spaces: () => [], text: '', current: null, createPlace: '', modules: () => [] },
)
const emit = defineEmits<{
  close: []
  create: []
  navigate: [module: ModuleId]
  select: [target: PlanningTarget]
}>()
const { t, te } = useI18n()
const stateName = useStandingName()
const query = ref('')
// Text handed over by a filter is a search even when it begins with the
// command prefix. Keep that intent while editing it and on returning from Actions.
const literalSearch = ref(false)
const actions = computed(() => !literalSearch.value && query.value.trimStart().startsWith('>'))
const queryLength = computed(() => Array.from(query.value.trim()).length)
const queryTooLong = computed(() => !actions.value && queryLength.value > 200)
const lastSearch = ref('')
const lastAction = ref('>')
const aimedKey = ref('')
const picked = ref<{ space: string; target: PlanningTarget } | null>(null)
const target = computed(() =>
  lastSearch.value.trim() ? (picked.value?.target ?? null) : props.current,
)
const { copyLink, note } = useWorkItemCopy(
  () => target.value?.reference ?? '',
  () => target.value,
)
const finderMode = computed(() => ({
  mode: actions.value ? 'actions' : 'tasks',
  label: t(actions.value ? 'finder.actionLabel' : 'finder.searchLabel'),
  placeholder: t(actions.value ? 'finder.actionPlaceholder' : 'finder.placeholder'),
  results: t(actions.value ? 'finder.actions' : 'finder.results'),
  keyboard: t(actions.value ? 'finder.actionKeys' : 'finder.keyboard'),
}))
const modes = computed(
  () =>
    [
      { value: 'tasks', label: t('finder.tasks') },
      { value: 'actions', label: t('finder.actions') },
    ] as const,
)
const retry = ref(0)
const loading = ref(false)
const PAGE_SIZE = 50
let searchController: AbortController | null = null
const pageState = ref<'loading' | 'failed' | 'added' | null>(null)
const pageWaits = computed(() => pageState.value === 'loading')
const resultsShifted = ref(false)
/** Why the whole search failed, as a code; null while it has not. */
const failure = ref<string | null>(null)
/** Enter was pressed before the rows arrived: open the first one when they do. */
const pendingOpen = ref(false)
type FinderResults = Pick<
  GlobalPlanningSearch,
  'query' | 'items' | 'coverage' | 'has_more' | 'next_cursor'
>
const result = ref<FinderResults | null>(null)

// Attached stores can be searchable without appearing in the local directory.
const searchSpaces = computed(() => {
  const spaces = new Map<string, SpaceName>()
  const add = (space: Pick<SpaceName, 'space_key' | 'data_scope_id'>) =>
    spaces.set(`${space.data_scope_id}:${space.space_key}`, { name: space.space_key, ...space })
  for (const entry of result.value?.coverage ?? []) add(entry.space_ref)
  for (const entry of result.value?.items ?? []) add(entry.target.space_ref)
  for (const space of props.spaces) add(space)
  return [...spaces.values()]
})
/**
 * The glyph before a result's reference, in a slot of its own so references align. The
 * one reading order puts the kind before the reference and the priority after it, so the
 * priority stands with the state on the line below.
 */
const LEAD = ['kind'] as const

/** A reason line names this many sources and counts the rest. */
const SOURCES_SHOWN = 3
/** The failures that stop every source at once, and the timeout. */
const FAILURES = new Set([
  'project_registry_unavailable',
  'planning_binding_invalid',
  'request_timeout',
])

/**
 * The sources that were not searched, one line per reason. A raw reason never
 * reaches the screen: the shared mapping reads an unknown one as "other".
 */
const skipped = computed(() => {
  const groups = new Map<string, string[]>()
  for (const entry of result.value?.coverage ?? []) {
    if (entry.status !== 'unavailable') continue
    const reason = skippedSourceReason(entry.reason)
    const sources = groups.get(reason) ?? []
    sources.push(distinguishedSpaceName(searchSpaces.value, entry.space_ref))
    groups.set(reason, sources)
  }
  return [...groups].map(([reason, sources]) => ({
    reason,
    label: t(`finder.reasons.${reason}`),
    // Each source is its own box, so a name moves to the next line whole rather
    // than breaking at its hyphen; the separator rides after it as text.
    sources: sources.slice(0, SOURCES_SHOWN).map((text, index, shown) => ({
      text,
      separator: index < shown.length - 1 ? ', ' : '',
    })),
    // The space is part of the text: a template would condense it away.
    more:
      sources.length > SOURCES_SHOWN
        ? ` ${t('finder.more', { count: sources.length - SOURCES_SHOWN })}`
        : '',
  }))
})
const unavailable = computed(() => {
  const coverage = result.value?.coverage ?? []
  return coverage.length > 0 && coverage.every((source) => source.status === 'unavailable')
})
/**
 * A query shaped like a task reference that names no task found here.
 *
 * Its rows are only text that mentions it, and Enter used to open the first of
 * them: a typo in a number silently landed on another task. The finder says the
 * number was not found, lists the mentions under that, and leaves Enter with
 * nothing to open until the reader picks one.
 */
const missingReference = computed(() => {
  const wanted = query.value.trim().toUpperCase()
  if (!result.value || !WORK_ITEM_REFERENCE.test(wanted)) return null
  return result.value.items.some((entry) => entry.item.reference === wanted) ? null : wanted
})
/** The row Enter opens with none highlighted: the first, unless a typed number was not found. */
const opensOnEnter = (response: FinderResults | null) =>
  missingReference.value ? undefined : response?.items[0]
/**
 * The search said as every wait is (`loadingPresence`): nothing for one that answers
 * quickly, and once said, long enough to be read, with its rows held back meanwhile. It
 * counts from the keystroke, the pause before the request included, because that is the
 * wait the reader has.
 */
const { shown: waitShown, held: waitHeld } = useLoadingPresence(
  () => loading.value && result.value === null,
)
/** A search told to open its first match says so; any other shows the outline of its rows. */
const opening = computed(() => Boolean(pendingOpen.value))
const waitsForRows = computed(() => waitHeld.value && !opening.value && !actions.value)
const rowsShown = computed(() => waitShown.value && waitsForRows.value)
const openingWords = computed(() => (waitShown.value && opening.value ? t('finder.opening') : ''))

function missingFeedback(reference: string) {
  const mentions = Boolean(result.value?.items.length)
  if (skipped.value.length)
    return t(mentions ? 'finder.partialMissingWithMatches' : 'finder.partialMissing', { reference })
  return t(mentions ? 'finder.missingWithMatches' : 'finder.missing', { reference })
}

/** The one sentence that says where the search stands, or nothing once rows speak for it. */
const feedback = computed(() => {
  if (actions.value) return note.value || (commands.value.length ? '' : t('finder.noActions'))
  if (queryTooLong.value) return t('finder.queryTooLong', { count: queryLength.value, limit: 200 })
  if (waitHeld.value) return openingWords.value
  if (failure.value !== null) {
    const known = FAILURES.has(failure.value) ? failure.value : 'request_failed'
    return t(`finder.failures.${known}`)
  }
  if (!hasQuery.value) return t('finder.prompt')
  if (unavailable.value) return t('finder.unavailable')
  if (missingReference.value) return missingFeedback(missingReference.value)
  if (result.value && !result.value.items.length)
    return t(skipped.value.length ? 'finder.partialEmpty' : 'finder.empty')
  return ''
})
const truncated = computed(() => !waitHeld.value && Boolean(result.value?.has_more))
const canExpand = computed(() => truncated.value && Boolean(result.value?.next_cursor))
/** What more there is stands after the rows from the first page on, the end of the last included. */
const paged = computed(() => canExpand.value || pageState.value !== null)
const pageControl = computed(() => ({
  busy: pageWaits.value || undefined,
  label: t(pageState.value === 'failed' ? 'finder.retryMore' : 'finder.expand'),
}))
const commandList = useTemplateRef<{ focusInput: () => void }>('command-list')
const canRetry = computed(() =>
  Boolean(
    !queryTooLong.value &&
    !actions.value &&
    (failure.value || resultsShifted.value || skipped.value.length),
  ),
)

function retrySearch() {
  aimedKey.value = ''
  commandList.value?.focusInput()
  retry.value++
}

const hasQuery = computed(() => Boolean(query.value.trim()))
type Found = GlobalPlanningSearch['items'][number]
const foundKey = ({ target, item }: Found) =>
  `${target.space_ref.data_scope_id}:${item.planning_space_id}:${item.work_item_id}`

async function expand(event: MouseEvent) {
  const previous = result.value
  const after = previous?.next_cursor
  const signal = searchController?.signal
  if (!previous || !after || !signal || pageWaits.value) return
  const button = event.currentTarget
  pageState.value = 'loading'
  try {
    const page = await searchGlobalPlanningWorkItems(previous.query, signal, PAGE_SIZE, after)
    if (signal.aborted) return
    const items = new Map(previous.items.map((entry) => [foundKey(entry), entry]))
    for (const entry of page.items) {
      const key = foundKey(entry)
      if (items.has(key)) resultsShifted.value = true
      items.set(key, entry)
    }
    const coverageKey = ({ space_ref }: GlobalPlanningSearch['coverage'][number]) =>
      `${space_ref.data_scope_id}:${space_ref.space_key}`
    const coverage = new Map(previous.coverage.map((entry) => [coverageKey(entry), entry]))
    for (const entry of page.coverage) {
      const key = coverageKey(entry)
      if (coverage.get(key)?.status !== 'unavailable') coverage.set(key, entry)
    }
    if (!page.next_cursor && button === document.activeElement) commandList.value?.focusInput()
    result.value = { ...page, items: [...items.values()], coverage: [...coverage.values()] }
    pageState.value = 'added'
  } catch {
    if (!signal.aborted) pageState.value = 'failed'
  }
}

/** What the registry can print for a result: its kind, priority and state, when the server sent them. */
function subjectOf({ item }: Found): FacetSubject | null {
  const { kind, priority, state, open, container_state, work } = item
  if (!kind || !priority) return null
  if (state === null) return { kind, priority, open, container_state, state }
  return state.category
    ? { kind, priority, open, container_state, work, state: { ...state, category: state.category } }
    : null
}

/** What was found outside the title, as words: the title says its own. */
function excerptOf(match: GlobalPlanningSearch['items'][number]['item']['match']) {
  return !match || match.source === 'title'
    ? null
    : { ...match, before: excerptWords(match.before), after: excerptWords(match.after) }
}

const foundRows = computed(() =>
  (waitHeld.value ? [] : (result.value?.items ?? [])).map((entry) => {
    const subject = subjectOf(entry)
    const space = distinguishedSpaceName(searchSpaces.value, entry.target.space_ref)
    const readonly = entry.target.writable ? [] : [t('finder.readonly')]
    return {
      key: foundKey(entry),
      space,
      target: entry.target,
      title: entry.item.title,
      runs: titleRuns(entry.item.title),
      reference: entry.item.reference,
      match: excerptOf(entry.item.match),
      subject,
      // With its marks the state is drawn, so the words after it are the rest.
      place: [space, ...readonly].join(' · '),
      // The whole words of a cut detail read in the order the row draws it: drawn with its
      // marks, the state before the space.
      detail: (subject
        ? [stateName(entry.item), space, ...readonly]
        : [space, stateName(entry.item), ...readonly]
      ).join(' · '),
    }
  }),
)

/** Capture the row before changing mode clears the search response. A miss or pending
 * query cannot hand commands an unrelated card, even when another card is open behind it. */
function updateQuery(value: string, intent: 'typing' | 'tasks' | 'actions' = 'typing') {
  const prefix = value.trimStart().startsWith('>')
  const literal = prefix && (intent === 'tasks' || (intent === 'typing' && literalSearch.value))
  if (actions.value) lastAction.value = query.value
  if (!actions.value && prefix && !literal) {
    lastSearch.value = query.value
    const explicit = foundRows.value.find((row) => row.key === aimedKey.value)
    const wanted = query.value.trim().toUpperCase()
    const exact = foundRows.value.filter((row) => row.reference === wanted)
    const row = explicit ?? (exact.length === 1 ? exact[0] : undefined)
    picked.value = row ? { space: row.space, target: row.target } : null
  }
  aimedKey.value = ''
  literalSearch.value = literal
  query.value = value
}

function setMode(mode: string) {
  if (mode === finderMode.value.mode) return
  if (mode === 'actions') updateQuery(lastAction.value, 'actions')
  else updateQuery(lastSearch.value, 'tasks')
}

type Action = {
  detail: string
  disabled: boolean
  key: string
  title: string
  run: () => void
}

const commands = computed(() => {
  const card = target.value
  const destination = card
    ? [
        card.reference,
        picked.value?.space ?? distinguishedSpaceName(props.spaces, card.space_ref),
      ].join(' · ')
    : t('finder.needTask')
  const rows: Action[] = [
    {
      key: 'open',
      title: card
        ? t('finder.openNamed', { reference: card.reference })
        : t(WORK_COMMANDS.open.label),
      detail: destination,
      disabled: !card,
      run: () => {
        if (card) select(card)
      },
    },
    {
      key: 'copyLink',
      title: card
        ? t('finder.copyNamed', { reference: card.reference })
        : t(WORK_COMMANDS.copyLink.label),
      detail: destination,
      disabled: !card,
      run: () => {
        if (card) void copyLink()
      },
    },
    {
      key: 'create',
      title: t(WORK_COMMANDS.create.label),
      detail: props.createPlace || t('finder.needBoard'),
      disabled: !props.createPlace,
      run: () => emit('create'),
    },
    ...props.modules.map((module) => ({
      key: `module:${module.module_id}`,
      title: t('finder.goTo', {
        place: te(module.title_key) ? t(module.title_key) : module.module_id,
      }),
      detail: '',
      disabled: false,
      run: () => emit('navigate', module.module_id),
    })),
  ]
  const filter = termOf(query.value.trimStart().slice(1))
  return rows.filter((row) =>
    [row.title, ...(row.key === 'create' ? [t('finder.createTerms')] : [])].some((words) =>
      holdsTerm(words, filter),
    ),
  )
})

type FinderRow = Pick<
  (typeof foundRows.value)[number],
  'key' | 'title' | 'detail' | 'subject' | 'place' | 'match'
> & {
  disabled?: boolean
  reference?: string
  runs?: ReturnType<typeof titleRuns>
}

const choices = computed<readonly FinderRow[]>(() =>
  actions.value
    ? commands.value.map((row) => ({ ...row, subject: null, match: null, place: '' }))
    : foundRows.value,
)

function selectKey(key: string) {
  if (!props.open) return
  if (actions.value) {
    const action = commands.value.find((row) => row.key === key)
    if (action && !action.disabled) action.run()
    return
  }
  const row = foundRows.value.find((entry) => entry.key === key)
  if (row) select(row.target)
}

/** Enter with no row highlighted opens the first one, now or once it arrives. */
function submit() {
  if (actions.value) {
    const first = commands.value.find((row) => !row.disabled)
    if (first) selectKey(first.key)
    return
  }
  if (loading.value) {
    pendingOpen.value = true
    return
  }
  const first = opensOnEnter(result.value)
  if (first) select(first.target)
}

// Declared ahead of the search, so the search that opening starts is already for this text.
watch(
  [() => props.open, () => props.text],
  ([open, text]) => {
    aimedKey.value = ''
    if (open && text) updateQuery(text, 'tasks')
    if (!open && actions.value) {
      updateQuery(lastSearch.value, 'tasks')
      picked.value = null
    }
  },
  { immediate: true, flush: 'sync' },
)

watch(
  [query, () => props.open, retry, actions],
  ([text, open], _previous, cleanup) => {
    aimedKey.value = ''
    result.value = null
    failure.value = null
    loading.value = false
    pageState.value = null
    resultsShifted.value = false
    pendingOpen.value = false
    searchController = null
    if (!open || !text.trim() || actions.value || queryTooLong.value) return
    const controller = new AbortController()
    searchController = controller
    const signal = controller.signal
    loading.value = true
    // Invalidate results and abort immediately. Only the next read waits for typing to stop.
    const { stop } = useTimeoutFn(() => {
      void searchGlobalPlanningWorkItems(text.trim(), signal, PAGE_SIZE, 'start')
        .then((response) => {
          if (signal.aborted) return
          result.value = response
          loading.value = false
          const first = opensOnEnter(response)
          if (pendingOpen.value && first) select(first.target)
        })
        .catch((error: unknown) => {
          if (!signal.aborted) failure.value = typedFailure(error).code
        })
        .finally(() => {
          if (signal.aborted) return
          loading.value = false
          pendingOpen.value = false
        })
    }, 250)
    cleanup(() => {
      stop()
      controller.abort()
    })
  },
  { immediate: true, flush: 'sync' },
)

function select(target: PlanningTarget) {
  if (!props.open || loading.value) return
  emit('select', target)
}
</script>

<template>
  <DialogFrame
    placement="top"
    :open="open"
    :title="t('finder.title')"
    :subtitle="t('finder.scope')"
    :close-label="t('finder.close')"
    @close="emit('close')"
  >
    <CommandList
      v-if="open"
      ref="command-list"
      :query="query"
      :invalid="queryTooLong"
      :label="finderMode.label"
      :placeholder="finderMode.placeholder"
      :results-label="finderMode.results"
      :items="choices"
      :loading="loading"
      :highlight-first="!missingReference"
      @aim="(key) => (aimedKey = key)"
      @update:query="updateQuery"
      @select="selectKey"
      @submit="submit"
    >
      <template #mode>
        <SegmentedControl
          size="compact"
          :label="t('finder.mode')"
          :options="modes"
          :model-value="finderMode.mode"
          @update:model-value="setMode"
        />
      </template>
      <template #lead="{ item }">
        <template v-if="item.subject">
          <FacetMarks
            v-for="facet in LEAD"
            :key="facet"
            class="finder-slot"
            surface="finder"
            :item="item.subject"
            :facets="[facet]"
            lead
          />
        </template>
      </template>
      <template #detail="{ item }">
        <template v-if="item.subject"
          ><FacetMarks
            class="finder-state"
            surface="finder"
            :item="item.subject"
            :facets="['priority', 'state']"
          /><span class="finder-place"
            ><span
              class="finder-dot"
              aria-hidden="true"
            >
              · </span
            >{{ item.place }}</span
          ></template
        >
        <template v-else>{{ item.detail }}</template>
      </template>
      <template #context="{ item }">
        <span
          v-if="item.match"
          class="finder-context"
        >
          <span class="finder-source">{{ t(`finder.sources.${item.match.source}`) }}</span>
          · {{ item.match.before }}<mark class="finder-match">{{ item.match.hit }}</mark
          >{{ item.match.after }}
        </span>
      </template>
      <template #feedback="{ id }">
        <div
          :id="id"
          class="finder-feedback"
          role="status"
          aria-live="polite"
        >
          <p v-if="feedback">{{ feedback }}</p>
          <WaitBlock
            v-if="waitsForRows"
            form="rows"
            :shown="rowsShown"
          />
          <div
            v-if="!waitHeld && skipped.length"
            class="finder-skipped"
          >
            <SemanticState
              dimension="platform-ui-state"
              state="degraded"
              :label="t('finder.partial')"
            />
            <ul class="finder-skipped-list">
              <li
                v-for="group in skipped"
                :key="group.reason"
                class="finder-skipped-line"
              >
                {{ group.label }}:
                <template
                  v-for="source in group.sources"
                  :key="source.text"
                  ><span class="finder-skipped-source">{{ source.text }}</span
                  >{{ source.separator }}</template
                >{{ group.more }}
              </li>
            </ul>
          </div>
          <p v-if="truncated && !canExpand">{{ t('finder.truncated') }}</p>
          <p v-if="resultsShifted">{{ t('finder.resultsShifted') }}</p>
        </div>
        <VButton
          v-if="canRetry"
          class="finder-retry"
          variant="secondary"
          @click="retrySearch"
          >{{ t('finder.retry') }}</VButton
        >
      </template>
      <template #after>
        <div
          v-if="paged"
          class="finder-after"
        >
          <VButton
            v-if="canExpand"
            class="finder-more"
            :aria-disabled="pageControl.busy"
            @click="expand"
            >{{ pageControl.label }}</VButton
          >
          <div
            class="finder-feedback"
            role="status"
          >
            <WaitPlace
              form="options"
              :waiting="pageWaits"
            >
              <p v-if="pageState === 'failed'">{{ t('finder.moreFailed') }}</p>
              <p v-else-if="pageState === 'added'">
                {{ t('finder.matchesShown', { count: result?.items.length ?? 0 }) }}
              </p>
            </WaitPlace>
          </div>
        </div>
      </template>
    </CommandList>
    <p class="finder-keyboard">{{ finderMode.keyboard }}</p>
  </DialogFrame>
</template>

<style scoped>
.finder-feedback {
  display: grid;
  gap: var(--space-2);
  color: var(--color-text-muted);
  font-size: var(--font-size-interface);

  &:empty {
    display: none;
  }
}

.finder-skipped {
  display: grid;
  gap: var(--space-1);
}

.finder-skipped-list {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

.finder-skipped-line {
  overflow-wrap: anywhere;
}

.finder-skipped-source {
  display: inline-block;
  max-width: 100%;
  color: var(--color-text);
  overflow-wrap: anywhere;
}

.finder-more,
.finder-retry {
  justify-self: start;
}

.finder-after {
  display: grid;
  gap: var(--space-2);
}

/* The space and the words after it are one piece of the detail's text, a dot before it. Where
   it does not fit beside the state, the piece moves to the next line whole, still cut there when
   it is longer than the line, and the line starts without a dot: the dot stands in the room the
   piece takes back from the state before it, and the detail clips it at its start, as a thread
   mark's line does. Drawn as a box of its own, the piece did not fit beside the state in one
   line, and the ellipsis hid it whole: «Done · …». */
.finder-state,
.finder-place {
  --separator: 0.85em;
}

.finder-state {
  margin-inline-end: calc(var(--separator));
}

.finder-place {
  padding-inline-start: calc(var(--separator));
  margin-inline-start: calc(-1 * var(--separator));
  white-space: nowrap;
}

/* Its spaces are kept, so the text reads « · » between the state and the space, as it is drawn,
   in the room of " · " in the interface font. */
.finder-dot {
  display: inline-block;
  inline-size: var(--separator);
  margin-inline-start: calc(-1 * var(--separator));
  text-align: center;
  white-space: pre;
}

/* Empty and occupied slots reserve the same width. A glyph shares the
   reference's baseline and cap height, which differ from the detail's. */
.finder-slot[data-surface='finder'] {
  justify-content: center;
  align-self: baseline;
  inline-size: var(--space-4);
  font: inherit;
}

.finder-context {
  grid-column: 2 / -1;
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.finder-match {
  color: var(--color-text);
  font: var(--font-label);
  background: transparent;
}

.finder-keyboard {
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
