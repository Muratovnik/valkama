<script setup lang="ts">
/** Completed turns share the questions dialog. Only a successful session opening records a receipt. */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import OpenAction from '@/features/session-open/OpenAction.vue'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import { fetchTurnResults, recordOpenedResult } from '@/shared/api/turnResultApi.ts'
import type { TurnResult } from '@/shared/api/turnResultApi.ts'
import { sessionName } from '@/shared/lib/actor.ts'
import SectionHeading from '@/shared/ui/SectionHeading.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ scope: QuestionScope | null }>()
const { t, d } = useI18n()
const items = ref<TurnResult[]>([])
const more = ref(false)
const failed = ref(false)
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
const root = ref<HTMLElement | null>(null)
let mounted = true
let current: AbortController | undefined
let timer: ReturnType<typeof setInterval> | undefined
const scopeKey = computed(() => JSON.stringify(props.scope))

function interacting() {
  return root.value?.matches(':hover') || root.value?.contains(document.activeElement)
}

async function refresh(force = false) {
  if (document.visibilityState === 'hidden' || (!force && interacting())) return
  current?.abort()
  const request = new AbortController()
  current = request
  try {
    const answer = await fetchTurnResults(props.scope, request.signal)
    // A background read may finish after someone moved to an action.
    if (request.signal.aborted || (!force && interacting())) return
    items.value = answer.items
    more.value = answer.has_more
    failed.value = false
  } catch {
    if (!request.signal.aborted) failed.value = true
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
    items.value = []
    more.value = false
    failed.value = false
    unsaved.value.clear()
    void refresh(true)
  },
  { immediate: true },
)
onMounted(() => {
  timer = setInterval(update, 30_000)
  window.addEventListener('focus', update)
  document.addEventListener('visibilitychange', update)
})
onUnmounted(() => {
  mounted = false
  current?.abort()
  clearInterval(timer)
  window.removeEventListener('focus', update)
  document.removeEventListener('visibilitychange', update)
})
</script>

<template>
  <section
    v-if="items.length || failed"
    ref="root"
    class="turn-results"
    :aria-label="t('requests.hub.results')"
  >
    <SectionHeading>{{ t('requests.hub.results') }}</SectionHeading>
    <p
      v-if="failed"
      role="status"
    >
      {{ t('requests.hub.resultsFailed') }}
      <VButton
        size="compact"
        @click="refresh(true)"
        >{{ t('requests.hub.resultsRetry') }}</VButton
      >
    </p>
    <ul class="turn-list">
      <li
        v-for="{ row, name, date, retry, key } in rows"
        :key="key"
        class="turn-row"
      >
        <OpenAction
          variant="text"
          :session="row.session"
          :name="name"
          @opened="opened(row)"
        />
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

.turn-time {
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
