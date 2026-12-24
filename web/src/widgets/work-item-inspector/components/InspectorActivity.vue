<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { createReusableTemplate } from '@vueuse/core'

import HistoryFilterBar from '@/widgets/work-item-inspector/components/HistoryFilterBar.vue'
import { eventWords, stateNamer } from '@/widgets/work-item-inspector/utils/eventWords.ts'
import {
  groupHistory,
  matchesRecorded,
} from '@/widgets/work-item-inspector/utils/historyRecords.ts'
import {
  buildActivity,
  labelEditRuns,
} from '@/widgets/work-item-inspector/utils/inspectorActivity.ts'
import type { ActivityEntry } from '@/widgets/work-item-inspector/utils/inspectorActivity.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { PlanningWorkflow, WorkItem } from '@/shared/api/planningModel.ts'
import { fetchHistoryEvent } from '@/shared/api/turnResultApi.ts'
import { actorName, actorSession } from '@/shared/lib/actor.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { usePutOffDay } from '@/shared/lib/usePutOffDay.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import RichText from '@/shared/ui/RichText.vue'
import SectionHeading from '@/shared/ui/SectionHeading.vue'
import SessionLink from '@/shared/ui/SessionLink.vue'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

const props = withDefaults(
  defineProps<{
    item: WorkItem
    eventId?: number
    exactReadable?: boolean
    /** The card's questions as its discussion read them, which name a question's events. */
    questions?: readonly InputRequestEntry[]
    /** The card's workflow, whose states name a transition's key; none in a global scope. */
    workflow?: PlanningWorkflow | null
  }>(),
  { questions: () => [], workflow: null, exactReadable: false },
)

const [DefineRecord, DrawRecord] = createReusableTemplate<{ entry: ActivityEntry }>()
const { t, te, d } = useI18n()
const query = defineModel<string>('query', { default: '' })
const selected = defineModel<Record<string, string>>('selected', { default: () => ({}) })
function reset() {
  query.value = ''
  selected.value = {}
}
watch(() => props.item.work_item_id, reset)

const entries = computed(() => buildActivity(props.item))
const emptyTitle = computed(() =>
  t(entries.value.length ? 'history.noMatches' : 'workItem.noActivity'),
)
const choices = computed(() => [
  {
    id: 'category',
    label: t('history.category'),
    options: [
      { value: '', label: t('history.all') },
      { value: 'event', label: t('history.events') },
      { value: 'ref', label: t('history.evidence') },
    ],
  },
  {
    id: 'author',
    label: t('history.actor'),
    options: [
      { value: '', label: t('history.allActors') },
      ...[...new Set(entries.value.map((entry) => entry.author).filter(Boolean))].map((value) => ({
        value,
        label: value,
      })),
    ],
  },
])
function title(entry: ActivityEntry) {
  return te(entry.titleKey)
    ? t(entry.titleKey)
    : t('history.unknownEvent', { action: entry.action ?? entry.kind })
}
const stateName = useStateName()
/** A transition's key as the reader sees its state, through the card's workflow. */
const nameState = computed(() => stateNamer(props.workflow?.states, stateName))
const putOffDay = usePutOffDay()
/** The row's second line in words; the recorded line stays in the entry for the search. */
function detail(entry: ActivityEntry) {
  return entry.kind === 'event'
    ? eventWords(entry, {
        comments: props.item.comments,
        t,
        questions: props.questions,
        mentions: props.item.mentions,
        nameState: nameState.value,
        day: putOffDay,
      })
    : entry.detail
}
/**
 * The mark of an event an agent's own decision recorded: the point's kind, in the words the Agent
 * decisions page names it by, so a decision read here is found there by the same name.
 */
function decisionMark(entry: ActivityEntry) {
  return entry.point ? t('history.ownDecision', { point: t(`decisionPoints.${entry.point}`) }) : ''
}
const groups = computed(() => {
  const { category, author } = selected.value
  const text = query.value.trim()
  const id = /^[#№]?\s*(\d+)$/u.exec(text)?.[1]
  const exact = id && (text !== id || entries.value.some((entry) => String(entry.eventId) === id))
  return groupHistory(entries.value, (entry) => entry.at).flatMap((group) => {
    const date = groupLabel(group.date)
    const records = group.records.filter((entry) => {
      if ((category && entry.kind !== category) || (author && entry.author !== author)) return false
      if (exact) return String(entry.eventId) === id
      return (
        !text ||
        matchesRecorded(
          [
            date,
            when(entry.at),
            title(entry),
            detail(entry),
            decisionMark(entry),
            actorName(entry.author),
            entry.author,
            entry.detail,
            referenceValue(entry),
          ],
          text,
        )
      )
    })
    return records.length
      ? [{ ...group, records, runs: labelEditRuns(records, Boolean(text || category || author)) }]
      : []
  })
})
const source = ref<ActivityEntry | null>(null)
const sourceStatus = ref<'loading' | 'ready' | 'missing' | 'readOnly' | 'failed'>('loading')
const sourceWaits = computed(() => sourceStatus.value === 'loading')
const sourceHead = ref<HTMLElement | null>(null)
const retry = ref(0)
watch(
  [() => props.eventId, () => props.item.work_item_id, () => props.exactReadable, retry],
  async ([id, item, readable], [previousId, previousItem], onCleanup) => {
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    source.value = null
    sourceStatus.value = 'loading'
    if (!id) return
    if (!readable) {
      sourceStatus.value = 'readOnly'
      return
    }
    // Focus once at entry. A slow read never takes it back from someone already typing.
    if (id !== previousId || item !== previousItem) {
      void nextTick(() => {
        if (!controller.signal.aborted && sourceHead.value) placeFocus(sourceHead.value)
      })
    }
    try {
      const row = await fetchHistoryEvent(item, props.item.reference, id, controller.signal)
      if (controller.signal.aborted) return
      if (!row) {
        sourceStatus.value = 'missing'
        return
      }
      source.value = {
        ...row,
        key: `source-${id}`,
        kind: 'event',
        titleKey: `activity.${row.action}`,
      }
      sourceStatus.value = 'ready'
    } catch {
      if (!controller.signal.aborted) sourceStatus.value = 'failed'
    }
  },
  { immediate: true },
)
function groupLabel(date: Date | null) {
  return date ? d(date, 'longDate') : t('history.unknownDate')
}
/** The group heading already says which day, so a row says only when in it. */
function when(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? value : d(date, 'time')
}
/** The reference value, unless the label already says it. */
function referenceValue(entry: ActivityEntry) {
  const value = entry.reference?.value ?? ''
  return value && value !== entry.detail ? value : ''
}
const sourceMessages = {
  loading: '',
  ready: '',
  missing: 'requests.hub.originGone',
  readOnly: 'history.eventReadOnly',
  failed: 'history.eventLoadFailed',
}
</script>

<template>
  <DefineRecord v-slot="{ entry }">
    <li
      class="entry"
      :data-kind="entry.kind"
    >
      <div class="entry-line">
        <span class="entry-title"
          >{{ title(entry) }}
          <span v-if="entry.eventId">{{ t('history.number', { id: entry.eventId }) }}</span></span
        >
        <span class="entry-at">{{ when(entry.at) }}</span>
      </div>
      <p
        v-if="entry.point"
        class="entry-point"
      >
        <VIcon
          name="agent"
          :size="14"
        />
        {{ decisionMark(entry) }}
      </p>
      <RichText
        v-if="detail(entry)"
        class="entry-detail"
        :source="detail(entry)"
      />
      <p
        v-if="referenceValue(entry)"
        class="entry-reference"
      >
        <RichText
          :source="referenceValue(entry)"
          inline
        />
      </p>
      <p
        v-if="entry.author"
        class="entry-author"
      >
        <SessionLink
          :session="actorSession(entry.author)"
          :fallback="actorName(entry.author)"
        />
      </p>
    </li>
  </DefineRecord>
  <div
    class="activity"
    data-hint-walk
  >
    <section
      v-if="eventId"
      class="history-group"
    >
      <h3
        ref="sourceHead"
        tabindex="-1"
        class="entry-title"
      >
        {{ t('requests.hub.origin', { id: eventId }) }}
      </h3>
      <WaitPlace
        form="options"
        :waiting="sourceWaits"
        announced
      >
        <ol
          v-if="source"
          class="feed"
        >
          <DrawRecord :entry="source" />
        </ol>
        <p
          v-else-if="sourceStatus !== 'loading'"
          role="status"
        >
          {{ t(sourceMessages[sourceStatus]) }}
        </p>
      </WaitPlace>
      <VButton
        v-if="sourceStatus === 'failed'"
        size="inline"
        variant="ghost"
        @click="retry += 1"
      >
        {{ t('platform.actions.retry') }}
      </VButton>
    </section>
    <HistoryFilterBar
      v-model:query="query"
      v-model:selected="selected"
      :search-label="t('history.search')"
      :choices="choices"
      searchable
    />
    <section
      v-for="group in groups"
      :key="group.key"
      class="history-group"
    >
      <SectionHeading
        as="h3"
        level="panel"
        >{{ groupLabel(group.date) }}</SectionHeading
      >
      <ol class="feed">
        <!-- What happened, then what it was about, then who: the recorded
             substance is the row's second line, where it used to hide inside a
             "Recorded details" disclosure on every single row. -->
        <template
          v-for="run in group.runs"
          :key="run[0]!.key"
        >
          <DrawRecord
            v-if="run.length === 1"
            :entry="run[0]!"
          />
          <li v-else>
            <VDisclosure>
              <template #summary>{{
                t('history.labelRun', { count: run.length, author: actorName(run[0]!.author) })
              }}</template>
              <ol class="feed">
                <DrawRecord
                  v-for="entry in run"
                  :key="entry.key"
                  :entry="entry"
                />
              </ol>
            </VDisclosure>
          </li>
        </template>
      </ol>
    </section>
    <DataEmptyState
      v-if="!groups.length"
      :title="emptyTitle"
      compact
    >
      <template
        v-if="entries.length"
        #action
      >
        <VButton @click="reset">{{ t('history.reset') }}</VButton>
      </template>
    </DataEmptyState>
  </div>
</template>

<style scoped>
.activity {
  display: grid;
  gap: var(--space-section);
}

.history-group {
  display: grid;
  gap: var(--space-heading-content);
}

.feed {
  display: grid;
  gap: var(--space-4);
  padding: 0;
  margin: 0;
  list-style: none;
}

.entry {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.entry-line {
  display: flex;
  gap: var(--space-3);
  justify-content: space-between;
  align-items: baseline;
}

.entry-title {
  color: var(--color-text);
  font: var(--font-label);
}

.entry-at {
  flex: 0 0 auto;
  color: var(--color-text-tertiary);
  font: var(--font-line);
  font-variant-numeric: tabular-nums;
}

.entry-point {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.entry-detail {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.entry-reference {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-line);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.entry-author {
  display: flex;
  gap: var(--space-2);
  align-items: baseline;
  margin: 0;
  color: var(--color-text-tertiary);
  font: var(--font-detail);
}
</style>
