<script setup lang="ts">
/** Completed turns share the questions dialog. Only a successful session opening records a receipt. */
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import OpenAction from '@/features/session-open/OpenAction.vue'
import { useResultFocus } from '@/features/session-open/useResultFocus.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import { fetchTurnResults, recordOpenedResult } from '@/shared/api/turnResultApi.ts'
import type { TurnResult } from '@/shared/api/turnResultApi.ts'
import { failureMessageKey, typedFailure } from '@/shared/api/typedFailure.ts'
import type { TypedFailure } from '@/shared/api/typedFailure.ts'
import { sessionName } from '@/shared/lib/actor.ts'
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
    name: row.reference
      ? [row.reference, row.title].join(' ')
      : sessionName(row.client, row.session),
    date: d(new Date(row.at), 'activity'),
    key: turnKey(row),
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

async function refresh(force = false) {
  // Focus and visibility often fire together. Keep the pending read for this
  // scope, and only supersede it on scope change, receipt or explicit retry.
  if (document.visibilityState === 'hidden') return
  if (!force && (current || interacting() || failure.value?.retryable === false)) return
  current?.abort()
  const request = new AbortController()
  current = request
  try {
    const answer = await fetchTurnResults(props.scope, request.signal)
    // A background read may finish after someone moved to an action.
    if (request.signal.aborted || (!force && interacting())) return
    items.value = answer.items
    more.value = answer.has_more
    failure.value = null
    loaded.value = true
  } catch (error) {
    if (!request.signal.aborted) failure.value = typedFailure(error)
  } finally {
    if (current === request) current = undefined
  }
}

async function opened(row: TurnResult) {
  const key = scopeKey.value
  const turn = turnKey(row)
  try {
    await recordOpenedResult(row)
    if (!mounted || key !== scopeKey.value) return
    current?.abort()
    items.value = items.value.filter((entry) => turnKey(entry) !== turn)
    unsaved.value.delete(turn)
    void refresh(true)
  } catch {
    if (mounted && key === scopeKey.value) unsaved.value.add(turn)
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
    <p
      v-else-if="failure"
      role="status"
    >
      {{ t('requests.hub.resultsFailed') }} {{ reason }}
      <VButton
        size="compact"
        @click="refresh(true)"
        >{{ t('requests.hub.resultsRetry') }}</VButton
      >
    </p>
    <p v-else-if="!items.length">{{ t('requests.hub.noResults') }}</p>
    <ul
      v-if="items.length"
      class="turn-list"
    >
      <li
        v-for="{ row, name, date, retry, key } in rows"
        :key="key"
        class="turn-row"
      >
        <div class="turn-action">
          <OpenAction
            variant="text"
            :session="row.session"
            :name="name"
            hide-copy
            @opened="opened(row)"
          />
          <SessionCopy
            v-if="!row.reference"
            :session="row.session"
          />
        </div>
        <time
          class="turn-time"
          :datetime="row.at"
          >{{ date }}</time
        >
        <p
          v-if="retry"
          role="status"
        >
          {{ t('requests.hub.resultUnsaved') }}
          <VButton
            size="compact"
            @click="opened(row)"
            >{{ t('requests.hub.resultsRetry') }}</VButton
          >
        </p>
      </li>
    </ul>
    <p
      v-if="more"
      class="turn-time"
    >
      {{ t('requests.hub.resultsMore') }}
    </p>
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

.turn-list {
  padding: 0;
  margin: 0;
  list-style: none;
}

.turn-action {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
}

.turn-time {
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
