<script setup lang="ts">
/**
 * What became of the card, by days, the newest first: who, once over what they did in a row
 * (`historyRuns`), then a line for each event — what it is called, what it was about, when.
 * A line that repeats the name or the time of the line over it draws neither, and keeps both for
 * a screen reader, which reads a line alone.
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { createReusableTemplate } from '@vueuse/core'

import HistoryFilterBar from '@/widgets/work-item-inspector/components/HistoryFilterBar.vue'
import { eventWords, stateNamer } from '@/widgets/work-item-inspector/utils/eventWords.ts'
import {
  groupHistory,
  matchesRecorded,
} from '@/widgets/work-item-inspector/utils/historyRecords.ts'
import { historyRuns, makerOf } from '@/widgets/work-item-inspector/utils/historyRuns.ts'
import type { HistoryRun } from '@/widgets/work-item-inspector/utils/historyRuns.ts'
import { buildActivity, eventEntry } from '@/widgets/work-item-inspector/utils/inspectorActivity.ts'
import type { ActivityEntry } from '@/widgets/work-item-inspector/utils/inspectorActivity.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { PlanningWorkflow, WorkItem } from '@/shared/api/planningModel.ts'
import { fetchHistoryEvent } from '@/shared/api/turnResultApi.ts'
import { actorName } from '@/shared/lib/actor.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { usePutOffDay } from '@/shared/lib/usePutOffDay.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import RichText from '@/shared/ui/RichText.vue'
import SectionHeading from '@/shared/ui/SectionHeading.vue'
import SessionLink from '@/shared/ui/SessionLink.vue'
import VButton from '@/shared/ui/VButton.vue'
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

const [DefineRun, DrawRun] = createReusableTemplate<{ run: HistoryRun }>()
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
const KINDS = [
  { value: 'event', label: 'history.events' },
  { value: 'ref', label: 'history.evidence' },
] as const
/** The person at this window writes as «user», which names nobody to them. */
const authorName = (author: string) => (author === 'user' ? t('requests.you') : actorName(author))
const { holderName, signature } = useSessionNames()
/** Whom an entry reads as made by: the name the feed signs it with. */
const signed = ({ agent, author, session }: ActivityEntry) =>
  signature(session, agent, authorName(author))
/** Those who made the entries, each once by that name, by the first entry each signed. */
const authors = computed(() => {
  const found = new Map<string, ActivityEntry>()
  for (const entry of entries.value) {
    const name = signed(entry)
    if (name && !found.has(name)) found.set(name, entry)
  }
  return [...found].map(([label, entry]) => ({ value: makerOf(entry), label }))
})
const choices = computed(() => [
  {
    id: 'category',
    label: t('history.category'),
    options: [
      { value: '', label: t('history.all') },
      ...KINDS.filter(({ value }) => entries.value.some((entry) => entry.kind === value)).map(
        ({ value, label }) => ({ value, label: t(label) }),
      ),
    ],
  },
  {
    id: 'author',
    label: t('history.actor'),
    options: [{ value: '', label: t('history.allActors') }, ...authors.value],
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
/** What the event was about, in words; the recorded line stays in the entry for the search. */
function detail(entry: ActivityEntry) {
  return entry.kind === 'event'
    ? eventWords(entry, {
        comments: props.item.comments,
        commits: props.item.commits,
        t,
        questions: props.questions,
        mentions: props.item.mentions,
        nameHolder: holderName,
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
/** The event number the search names, as the discussion's link to a move writes it there. */
const numbered = computed(() => /^[#№]?\s*(\d+)$/u.exec(query.value.trim())?.[1] ?? '')
const groups = computed(() => {
  const { category, author } = selected.value
  const wanted = authors.value.find(({ value }) => value === author)?.label
  const text = query.value.trim()
  const id = numbered.value
  const exact = id && (text !== id || entries.value.some((entry) => String(entry.eventId) === id))
  return groupHistory(entries.value, (entry) => entry.at).flatMap((group) => {
    const date = groupLabel(group.date)
    const records = group.records.filter((entry) => {
      if (category && entry.kind !== category) return false
      if (author && signed(entry) !== wanted) return false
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
            signed(entry),
            authorName(entry.author),
            entry.author,
            entry.detail,
            referenceValue(entry),
          ],
          text,
        )
      )
    })
    return records.length ? [{ ...group, runs: runsOf(records) }] : []
  })
})
const runsOf = (records: readonly ActivityEntry[]) =>
  historyRuns(records, { title, when: (entry) => when(entry.at) })
const source = ref<ActivityEntry | null>(null)
const sourceRuns = computed(() => (source.value ? runsOf([source.value]) : []))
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
      source.value = eventEntry(row, `source-${id}`)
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
  <DefineRun v-slot="{ run }">
    <p
      v-if="run.entry.author"
      class="entry-author"
    >
      <SessionLink
        :session="run.entry.session"
        :agent="run.entry.agent"
        :fallback="authorName(run.entry.author)"
      />
    </p>
    <ol class="feed">
      <li
        v-for="{ entry, named, timed } in run.rows"
        :key="entry.key"
        class="entry"
        :class="{ named }"
        :data-kind="entry.kind"
      >
        <span
          class="entry-title"
          :class="{ 'visually-hidden': !named }"
          >{{ title(entry) }}</span
        >
        <div class="entry-body">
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
            v-if="entry.point"
            class="entry-point"
          >
            <VIcon
              name="agent"
              :size="14"
            />
            {{ decisionMark(entry) }}
          </p>
        </div>
        <span
          v-if="numbered && String(entry.eventId) === numbered"
          class="entry-number"
          >{{ t('history.number', { id: entry.eventId }) }}</span
        >
        <span class="entry-at"
          ><span :class="{ 'visually-hidden': !timed }">{{ when(entry.at) }}</span></span
        >
      </li>
    </ol>
  </DefineRun>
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
        class="source-title"
      >
        {{ t('requests.hub.origin', { id: eventId }) }}
      </h3>
      <WaitPlace
        form="options"
        :waiting="sourceWaits"
        announced
      >
        <DrawRun
          v-for="run in sourceRuns"
          :key="run.key"
          :run="run"
        />
        <p
          v-if="!source && !sourceWaits"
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
      <div
        v-for="run in group.runs"
        :key="run.key"
        class="history-run"
        data-history-run
      >
        <DrawRun :run="run" />
      </div>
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

.history-run {
  display: grid;
  gap: var(--space-2);

  & + & {
    margin-top: var(--space-2);
  }
}

.source-title {
  color: var(--color-text);
  font: var(--font-label);
}

/* What it is called, what it was about, when: one column for each down the day, so every line is
   read by the column that answers the reader's question. Its number stands before the time while
   the search asks by number, and nowhere else. */
.feed {
  display: grid;
  gap: var(--space-2) 0;
  padding: 0;
  margin: 0;
  list-style: none;
}

.entry {
  display: grid;
  grid-template-areas: 'title body number at';
  grid-template-columns: 11rem minmax(0, 1fr) auto auto;
  align-items: baseline;
  min-width: 0;
  font: var(--font-detail);
}

.entry-author {
  margin: 0;
  font: var(--font-label);
}

.entry-title {
  grid-area: title;
  padding-inline-end: var(--space-3);
  color: var(--color-text-muted);
}

.entry-body {
  display: grid;
  grid-area: body;
  gap: var(--space-half);
  min-width: 0;
}

.entry-number,
.entry-at {
  color: var(--color-text-tertiary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.entry-number {
  grid-area: number;
  padding-inline-start: var(--space-3);
}

.entry-at {
  grid-area: at;
  padding-inline-start: var(--space-3);
}

.entry-detail,
.entry-reference,
.entry-point {
  margin: 0;
  color: var(--color-text);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.entry-point {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  color: var(--color-text-muted);
}

/* With no room for two columns of words, what the event is called stands over what it was
   about, and only where the line says it. */
@container drawer (width < 520px) {
  .entry {
    grid-template-areas: 'body number at';
    grid-template-columns: minmax(0, 1fr) auto auto;

    &.named {
      grid-template-areas: 'title number at' 'body body body';
    }
  }
}
</style>
