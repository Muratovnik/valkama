<script setup lang="ts">
/** Reading and launching leave a turn here until the reader explicitly marks it. */
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import OpenAction from '@/features/session-open/OpenAction.vue'
import ResultNotice from '@/features/session-open/ResultNotice.vue'
import TranscriptAction from '@/features/session-open/TranscriptAction.vue'
import { useResultFocus } from '@/features/session-open/useResultFocus.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import { fetchTurnResults, recordOpenedResult } from '@/shared/api/turnResultApi.ts'
import type { TurnResult } from '@/shared/api/turnResultApi.ts'
import { failureMessageKey, typedFailure } from '@/shared/api/typedFailure.ts'
import type { TypedFailure } from '@/shared/api/typedFailure.ts'
import { sessionName } from '@/shared/lib/actor.ts'
import { sessionFamilyOf } from '@/shared/lib/settings.ts'
import { useBackgroundRefresh } from '@/shared/lib/useBackgroundRefresh.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import SectionHeading from '@/shared/ui/SectionHeading.vue'
import SessionCopy from '@/shared/ui/SessionCopy.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ scope: QuestionScope | null }>()
const emit = defineEmits<{ summary: [label: string] }>()
const { t, d } = useI18n()
const items = ref<TurnResult[]>([])
const more = ref(false)
const paging = ref(false)
const pageFailed = ref(false)
const saving = ref(new Set<string>())
let pages = 1
const failure = ref<TypedFailure | null>(null)
const loaded = ref(false)
const { shown, held } = useLoadingPresence(() => !loaded.value && !failure.value)
const loading = computed(() => (shown.value ? t('platform.states.loading') : ''))
const reason = computed(() => (failure.value ? t(failureMessageKey(failure.value)) : ''))

const summary = computed(() => {
  if (failure.value) return t('requests.hub.resultsProblem')
  return items.value.length
    ? t('requests.hub.resultsCount', {
        count: more.value ? `${items.value.length}+` : items.value.length,
      })
    : t('requests.hub.resultsTab')
})
watch(summary, (label) => emit('summary', label), { immediate: true })

// Restoring an older store may reuse an event id for a different turn.
function turnKey(row: TurnResult) {
  return JSON.stringify([row.session, row.event_id, row.at])
}
const unsaved = ref(new Set<string>())
const rows = computed(() =>
  items.value.map((row) => ({
    row,
    name:
      [row.reference, row.title].filter(Boolean).join(' ') || sessionName(row.client, row.session),
    date: d(new Date(row.at), 'activity'),
    key: turnKey(row),
    source: row.title || row.reference ? row.client : t('requests.hub.sessionOnly'),
    pending: saving.value.has(turnKey(row)),
    retry: unsaved.value.has(turnKey(row)),
  })),
)
const root = useResultFocus((panel, index) => {
  const remaining = panel.querySelectorAll('li')
  const next = remaining[Math.min(index, remaining.length - 1)]
  return next?.querySelector('button') ?? panel.querySelector('button') ?? panel
})
let mounted = true
let current: AbortController | undefined
const scopeKey = computed(() => JSON.stringify(props.scope))

function interacting() {
  // Do not move an action from under a pointer or a keyboard user. Hovering
  // a message with no rows must not prevent recovery on the next poll.
  return (
    (items.value.length > 0 && root.value?.matches(':hover')) ||
    (document.activeElement !== root.value && root.value?.contains(document.activeElement))
  )
}

async function readPages(scope: QuestionScope | null, signal: AbortSignal, append: boolean) {
  const next = append ? [...items.value] : []
  const seen = new Set(next.map((row) => row.event_id))
  const limit = append ? 1 : pages
  let hasMore: boolean
  let read = 0
  do {
    const last = next.at(-1)
    const answer = last
      ? await fetchTurnResults(scope, signal, last.event_id)
      : await fetchTurnResults(scope, signal)
    signal.throwIfAborted()
    if (answer.has_more && !answer.items.length) throw new Error('Empty continuation')
    for (const item of answer.items) {
      if (seen.has(item.event_id)) throw new Error('Repeated turn result')
      seen.add(item.event_id)
      next.push(item)
    }
    hasMore = answer.has_more
    read += 1
  } while (hasMore && read < limit)
  return { next, hasMore, read }
}

async function refresh(force = false, append = false) {
  // Focus and visibility often fire together. Keep the pending read for this
  // scope, and only supersede it on scope change, receipt or explicit retry.
  if (document.visibilityState === 'hidden') return
  if (!force && (current || interacting() || failure.value?.retryable === false)) return
  current?.abort()
  const request = new AbortController()
  current = request
  paging.value = append
  try {
    const { next, hasMore, read } = await readPages(props.scope, request.signal, append)
    // A background read may finish after someone moved to an action.
    if (request.signal.aborted || (!force && interacting())) return
    items.value = next
    more.value = hasMore
    pages = append ? pages + 1 : read
    pageFailed.value = false
    failure.value = null
    loaded.value = true
  } catch (error) {
    if (!request.signal.aborted) {
      pageFailed.value = append
      failure.value = typedFailure(error)
    }
  } finally {
    if (current === request) {
      current = undefined
      paging.value = false
    }
  }
}

async function markRead(row: TurnResult) {
  const key = scopeKey.value
  const turn = turnKey(row)
  if (saving.value.has(turn)) return
  saving.value.add(turn)
  try {
    await recordOpenedResult(row)
    if (!mounted || key !== scopeKey.value) return
    current?.abort()
    items.value = items.value.filter((entry) => turnKey(entry) !== turn)
    unsaved.value.delete(turn)
    void refresh(true)
  } catch {
    if (mounted && key === scopeKey.value) unsaved.value.add(turn)
  } finally {
    saving.value.delete(turn)
  }
}

function update() {
  void refresh()
}
watch(
  scopeKey,
  () => {
    current?.abort()
    current = undefined
    items.value = []
    more.value = false
    pages = 1
    pageFailed.value = false
    paging.value = false
    failure.value = null
    loaded.value = false
    unsaved.value.clear()
    void refresh(true)
  },
  { immediate: true },
)
useBackgroundRefresh(update)
onUnmounted(() => {
  mounted = false
  current?.abort()
})
defineExpose({ refresh: () => void refresh(true) })
</script>

<template>
  <section
    ref="root"
    tabindex="-1"
    class="turn-results"
    :aria-label="t('requests.hub.results')"
  >
    <SectionHeading v-if="items.length">{{ t('requests.hub.results') }}</SectionHeading>
    <span
      v-if="held"
      role="status"
      >{{ loading }}</span
    >
    <ResultNotice
      v-else-if="failure"
      @retry="refresh(true, pageFailed)"
    >
      {{ t('requests.hub.resultsFailed') }} {{ reason }}
    </ResultNotice>
    <p v-else-if="!items.length">{{ t('requests.hub.noResults') }}</p>
    <ul
      v-if="items.length"
      class="turn-list"
    >
      <li
        v-for="{ row, name, date, retry, key, source, pending } in rows"
        :key="key"
        class="turn-row"
      >
        <div class="turn-action">
          <TranscriptAction
            :session="row.session"
            :client="row.client"
            :label="name"
            :short-id="name"
          />
          <SessionCopy :session="row.session" />
          <OpenAction
            :transcript="false"
            :family="sessionFamilyOf(row.client)"
            :session="row.session"
            destination
          />
        </div>
        <div class="turn-details">
          <time
            class="turn-time"
            :datetime="row.at"
            >{{ source }} · {{ date }}</time
          >
          <VButton
            v-if="!retry"
            variant="text"
            size="compact"
            :aria-busy="pending"
            @click="markRead(row)"
            >{{ t('requests.hub.markRead') }}</VButton
          >
        </div>
        <ResultNotice
          v-if="retry"
          class="receipt-notice"
          @retry="markRead(row)"
        >
          {{ t('requests.hub.resultUnsaved') }}
        </ResultNotice>
      </li>
    </ul>
    <VButton
      v-if="more"
      variant="text"
      :aria-busy="paging"
      @click="!paging && refresh(true, true)"
    >
      {{ t('requests.hub.resultsMore') }}
    </VButton>
  </section>
</template>

<style scoped>
.turn-results,
.turn-list,
.turn-row {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.turn-results {
  gap: var(--space-2);
}

.receipt-notice {
  margin-block: var(--space-1) var(--space-2);
}

.turn-list {
  padding: 0;
  margin: 0;
  list-style: none;
}

.turn-row {
  padding: var(--space-3);
  background: var(--color-surface-muted);
}

.turn-details {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
}

.turn-action {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
}

.turn-time {
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
