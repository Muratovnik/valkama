<script setup lang="ts">
/**
 * How the work goes: the newest events of the main store, one row for one write to a task. The
 * rest of the list opens in place. New rows come on top and the last makes room for them, unless
 * the reader is among the rows. A list grown so is cut back once the rest of it is out of sight.
 */
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import HomeMore from '@/pages/planning/home/HomeMore.vue'
import { useHomeRead } from '@/pages/planning/home/homeRead.ts'
import HomeRow from '@/pages/planning/home/HomeRow.vue'
import HomeState from '@/pages/planning/home/HomeState.vue'
import { rowsRead } from '@/pages/planning/home/rowsRead.ts'

import { fetchActivity } from '@/shared/api/activityApi.ts'
import type { ActivityEvent } from '@/shared/api/activityApi.ts'
import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { spaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import ResultNotice from '@/shared/ui/ResultNotice.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'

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
const { failed, load, read, restart, stateOf } = useHomeRead<{
  count: number
  events: ActivityEvent[]
}>(async (signal, onShow) => {
  const { among, seen } = rowsRead(onShow && list.value)
  const least = Math.max(wanted, seen)
  const most = among ? Math.min(least + STEP, MOST) : least
  // One past the rows on show says whether there is more.
  const events = await fetchActivity({ count: most + 1, space: props.space }, signal)
  const last = among ? onShow?.events.slice(0, onShow.count).at(-1) : undefined
  const kept = events.findIndex(({ event_id }) => event_id === last?.event_id) + 1
  return { count: Math.min(Math.max(least, kept), most), events }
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
  const last = list.value?.lastElementChild
  wanted = Math.min((read.value?.count ?? 0) + STEP, MOST)
  await load(true)
  await nextTick()
  if (!more.value) placeFocus(last?.nextElementSibling?.querySelector('a'))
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
    <div class="home-panel">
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
      <HomeMore
        v-if="more && !failed"
        data-part="more-events"
        @click="showMore"
        >{{ t('home.eventsMore') }}</HomeMore
      >
    </div>
    <ResultNotice
      v-if="failed"
      @retry="showMore"
      >{{ t('home.eventsFailed') }}</ResultNotice
    >
  </HomeState>
</template>

<style scoped src="./home-list.css"></style>
