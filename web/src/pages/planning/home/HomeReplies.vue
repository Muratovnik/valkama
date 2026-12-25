<script setup lang="ts">
/**
 * What the agents answered that the reader has not opened yet, the newest first: how each answer
 * begins, by its conversation. Opening one takes it off here, off the section's list of them and
 * off the left panel alike (`useSeenTurns`).
 */
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useHomeRead } from '@/pages/planning/home/homeRead.ts'
import HomeRow from '@/pages/planning/home/HomeRow.vue'
import HomeState from '@/pages/planning/home/HomeState.vue'

import { requestsRoute } from '@/features/input-requests/utils/requestsAddress.ts'

import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { fetchTurnResults } from '@/shared/api/turnResultApi.ts'
import type { TurnResult } from '@/shared/api/turnResultApi.ts'
import { plainText } from '@/shared/lib/richText.ts'
import { useSeenTurns } from '@/shared/lib/seenTurns.ts'
import { ranIn, useSessionNames } from '@/shared/lib/sessionNames.ts'
import { useTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import VButton from '@/shared/ui/VButton.vue'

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
const { load, read, restart, stateOf } = useHomeRead((signal) =>
  fetchTurnResults(scope.value, signal),
)
watch(() => props.space, restart)

const rows = computed(() =>
  (read.value?.items ?? []).slice(0, SHOWN).map((row) => ({
    key: row.event_id,
    at: row.at,
    facts: [row.reference ?? ranIn(row), plainText(row.message ?? '')],
    row,
    title: nameOf(row.session) || row.title || row.folder || t('liveWork.unnamed'),
  })),
)
const more = computed(() => (read.value?.items.length ?? 0) > SHOWN || read.value?.has_more)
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
    <ul class="home-list">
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
    <VButton
      v-if="more"
      class="home-more"
      variant="text"
      size="compact"
      data-part="all-replies"
      @click="openAll"
      >{{ t('home.repliesAll') }}</VButton
    >
  </HomeState>
</template>

<style scoped src="./home-list.css"></style>
