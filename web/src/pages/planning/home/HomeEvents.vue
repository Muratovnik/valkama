<script setup lang="ts">
/**
 * What came to an end lately in every space of the main store, the newest first: a task done,
 * cancelled, blocked or handed over for a check, and a goal filed. How the work went is its
 * card's to tell. It is read again in the background; a read that fails then changes nothing,
 * since what is on show is still what happened.
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import HomeBlock from '@/pages/planning/home/HomeBlock.vue'
import HomeRow from '@/pages/planning/home/HomeRow.vue'

import { fetchOutcomes } from '@/shared/api/activityApi.ts'
import type { Outcome } from '@/shared/api/activityApi.ts'
import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { spaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import { useBackgroundRefresh } from '@/shared/lib/useBackgroundRefresh.ts'
import SemanticState from '@/shared/ui/SemanticState.vue'

const props = defineProps<{
  /** The main store, which every event is in; null until the context names it. */
  store: string | null
}>()
const emit = defineEmits<{ go: [route: PlatformRoute] }>()
const SHOWN = 7
const { t } = useI18n()
const spaces = useSpaceNames()
const events = ref<Outcome[] | null>(null)
const failed = ref(false)
let request: AbortController | undefined

async function load() {
  if (document.visibilityState === 'hidden') return
  request?.abort()
  const { signal } = (request = new AbortController())
  failed.value = false
  try {
    const next = await fetchOutcomes(SHOWN, signal)
    if (!signal.aborted) events.value = next
  } catch {
    if (!signal.aborted) failed.value = events.value === null
  }
}
void load()
useBackgroundRefresh(() => void load())
onBeforeUnmount(() => request?.abort())

const rows = computed(() =>
  props.store === null
    ? []
    : (events.value ?? []).map(({ action, at, event_id, reference, state_category, title }) => {
        const space_key = reference.slice(0, reference.lastIndexOf('-'))
        const space_ref = { data_scope_id: props.store ?? '', space_key }
        const filed = action === 'created' || state_category === null
        return {
          key: event_id,
          at,
          category: filed ? null : state_category,
          facts: [
            ...(filed ? [t('home.filed')] : []),
            reference,
            spaceName(spaces.value, space_ref),
          ],
          route: planningTargetRoute({ reference, space_ref, writable: true }),
          title,
        }
      }),
)
const state = computed(() => {
  if (failed.value) return 'failed'
  if (events.value === null || props.store === null) return 'loading'
  return rows.value.length ? 'ready' : 'empty'
})
defineExpose({ refresh: load })
</script>

<template>
  <HomeBlock
    form="rows"
    :title="t('home.events')"
    :state="state"
    :empty="t('home.eventsEmpty')"
    :failure="t('home.eventsFailed')"
    @retry="load"
  >
    <ul class="home-list">
      <li
        v-for="row in rows"
        :key="row.key"
      >
        <HomeRow
          :at="row.at"
          :facts="row.facts"
          :route="row.route"
          :title="row.title"
          @open="emit('go', row.route)"
        >
          <template
            v-if="row.category"
            #mark
          >
            <SemanticState
              dimension="work-item-state"
              :state="row.category"
              :label="t(`workItem.category.${row.category}`)"
              quiet
            />
          </template>
        </HomeRow>
      </li>
    </ul>
  </HomeBlock>
</template>

<style scoped src="./home-list.css"></style>
