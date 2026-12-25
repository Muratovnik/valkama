<script setup lang="ts">
/**
 * What the agents answered that the reader has not opened yet, the newest first: how each answer
 * begins, by its conversation. Opening one takes it off here, off the section's list of them and
 * off the left panel alike (`useSeenTurns`). A newer answer takes the last row's place, unless the
 * reader is among the rows, as in the course of work (`HomeCourse`).
 */
import { computed, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import HomeMore from '@/pages/planning/home/HomeMore.vue'
import { useHomeRead } from '@/pages/planning/home/homeRead.ts'
import HomeRow from '@/pages/planning/home/HomeRow.vue'
import HomeState from '@/pages/planning/home/HomeState.vue'
import { rowsRead } from '@/pages/planning/home/rowsRead.ts'

import { requestsRoute } from '@/features/input-requests/utils/requestsAddress.ts'

import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { fetchTurnResults } from '@/shared/api/turnResultApi.ts'
import type { TurnResult } from '@/shared/api/turnResultApi.ts'
import { plainText } from '@/shared/lib/richText.ts'
import { useSeenTurns } from '@/shared/lib/seenTurns.ts'
import { ranIn, useSessionNames } from '@/shared/lib/sessionNames.ts'
import { useTranscriptOpening } from '@/shared/lib/sessionReading.ts'

const props = defineProps<{
  /** The key of the one space told of, or null for every one. */
  space: string | null
  /** The main store, which every session is of. */
  store: string
}>()
const emit = defineEmits<{ go: [route: PlatformRoute] }>()
const SHOWN = 7
const { t } = useI18n()
const { nameOf } = useSessionNames()
const { see } = useSeenTurns()
const reader = useTranscriptOpening()

const scope = computed(() =>
  props.space === null
    ? null
    : {
        kinds: [],
        labels: [],
        project: null,
        space: { data_scope_id: props.store, space_key: props.space },
      },
)
const list = useTemplateRef<HTMLUListElement>('list')
const { load, read, restart, stateOf } = useHomeRead<{
  count: number
  has_more: boolean
  items: TurnResult[]
}>(async (signal, onShow) => {
  const { among, seen } = rowsRead(onShow && list.value)
  const { has_more, items } = await fetchTurnResults(scope.value, signal)
  const last = among ? onShow?.items.slice(0, onShow.count).at(-1) : undefined
  const kept = items.findIndex(({ event_id }) => event_id === last?.event_id) + 1
  return { count: Math.max(SHOWN, seen, kept), has_more, items }
})
watch(() => props.space, restart)

const rows = computed(() =>
  (read.value?.items ?? []).slice(0, read.value?.count).map((row) => ({
    key: row.event_id,
    at: row.at,
    facts: [row.reference ?? ranIn(row), plainText(row.message ?? '')],
    row,
    title: nameOf(row.session) || row.title || row.folder || t('liveWork.unnamed'),
  })),
)
const more = computed(
  () => read.value !== null && (read.value.items.length > read.value.count || read.value.has_more),
)
const state = computed(() => stateOf(rows.value.length))
const openAll = () => emit('go', requestsRoute(scope.value, { question: null, tab: 'news' }))
function open({ at, client, session }: TurnResult, title: string) {
  reader.open?.({ session_id: session, client, sessionTitle: title })
  see(session, at)
  if (read.value)
    read.value = {
      ...read.value,
      items: read.value.items.filter((each) => each.session !== session),
    }
}
defineExpose({ refresh: load })
</script>

<template>
  <HomeState
    form="rows"
    room="replies"
    :state="state"
    :empty="t('home.repliesEmpty')"
    :failure="t('home.repliesFailed')"
    @retry="load"
  >
    <div class="home-panel">
      <ul
        ref="list"
        class="home-list"
      >
        <li
          v-for="{ at, facts, key, row, title } in rows"
          :key="key"
        >
          <HomeRow
            :at="at"
            :facts="facts"
            :route="null"
            :title="title"
            said
            @open="open(row, title)"
          />
        </li>
      </ul>
      <HomeMore
        v-if="more"
        data-part="all-replies"
        @click="openAll"
        >{{ t('home.repliesAll') }}</HomeMore
      >
    </div>
  </HomeState>
</template>

<style scoped src="./home-list.css"></style>
