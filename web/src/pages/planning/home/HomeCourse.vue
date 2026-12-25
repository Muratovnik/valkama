<script setup lang="ts">
/**
 * How the work goes: the newest events of the main store, one row for one write to a task. The
 * rest of the list opens in place.
 */
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useHomeRead } from '@/pages/planning/home/homeRead.ts'
import HomeRow from '@/pages/planning/home/HomeRow.vue'
import HomeState from '@/pages/planning/home/HomeState.vue'

import { fetchActivity } from '@/shared/api/activityApi.ts'
import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { spaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import ResultNotice from '@/shared/ui/ResultNotice.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  /** The key of the one space told of, or null for every one. */
  space: string | null
  /** The main store, which every event is in. */
  store: string
}>()
const emit = defineEmits<{ go: [route: PlatformRoute] }>()
const SHOWN = 7
const STEP = 20
/** Further back a task's own history is the place to read. */
const MOST = SHOWN + 4 * STEP
const { t } = useI18n()
const spaces = useSpaceNames()

const list = useTemplateRef<HTMLUListElement>('list')
/** How many rows the next read asks for, which a press raises and a refresh keeps. */
let wanted = SHOWN
const { failed, load, read, restart, stateOf } = useHomeRead(async (signal) => {
  const count = wanted
  // One past the rows on show says whether there is more.
  return { count, events: await fetchActivity({ count: count + 1, space: props.space }, signal) }
})
watch(
  () => props.space,
  () => {
    wanted = SHOWN
    restart()
  },
)

const rows = computed(() =>
  (read.value?.events ?? []).slice(0, read.value?.count).map((event) => {
    const { action, at, event_id, goal_or_stage, reference, state_category, title } = event
    const space_key = reference.slice(0, reference.lastIndexOf('-'))
    const space_ref = { data_scope_id: props.store, space_key }
    const category = action === 'transitioned' ? state_category : null
    const what = action === 'created' && goal_or_stage ? 'goal' : action
    return {
      key: event_id,
      at,
      category,
      facts: [
        category ? '' : t(`home.event.${what}`),
        reference,
        props.space === null ? spaceName(spaces.value, space_ref) : '',
      ],
      route: planningTargetRoute({ reference, space_ref, writable: true }),
      title,
    }
  }),
)
const more = computed(
  () =>
    read.value !== null && read.value.events.length > read.value.count && read.value.count < MOST,
)
/** Adds rows in place. The last step takes its button away, so focus goes to the first new row. */
async function showMore() {
  const from = read.value?.count ?? 0
  wanted = from + STEP
  await load(true)
  await nextTick()
  if (!more.value) placeFocus(list.value?.children[from]?.querySelector('a'))
}
const state = computed(() => stateOf(rows.value.length))
defineExpose({ refresh: load })
</script>

<template>
  <HomeState
    form="rows"
    room="course"
    :state="state"
    :empty="t('home.courseEmpty')"
    :failure="t('home.eventsFailed')"
    @retry="load"
  >
    <ul
      ref="list"
      class="home-list"
    >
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
    <ResultNotice
      v-if="failed"
      @retry="showMore"
      >{{ t('home.eventsFailed') }}</ResultNotice
    >
    <VButton
      v-else-if="more"
      class="home-more"
      variant="text"
      size="compact"
      data-part="more-events"
      @click="showMore"
      >{{ t('home.eventsMore') }}</VButton
    >
  </HomeState>
</template>

<style scoped src="./home-list.css"></style>
