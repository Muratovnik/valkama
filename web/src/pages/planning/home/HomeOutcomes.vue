<script setup lang="ts">
/**
 * What the work came to while the reader was away, by the day: how much ended, then what moved
 * most, a goal for everything that ended under it. A day opens whole in place, and the days
 * before come one at a time; further back the board and Volumes are the place to read.
 */
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import HomeMore from '@/pages/planning/home/HomeMore.vue'
import { useHomeRead } from '@/pages/planning/home/homeRead.ts'
import HomeRow from '@/pages/planning/home/HomeRow.vue'
import HomeState from '@/pages/planning/home/HomeState.vue'

import { ENDS, fetchOutcomes } from '@/shared/api/outcomesApi.ts'
import type { Ended } from '@/shared/api/outcomesApi.ts'
import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { daysWords, localDay, shiftDays } from '@/shared/lib/periodDays.ts'
import { spaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'
import ResultNotice from '@/shared/ui/ResultNotice.vue'
import SectionHeading from '@/shared/ui/SectionHeading.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'

const props = defineProps<{
  /** The key of the one space told of, or null for every one. */
  space: string | null
  /** The main store, which every task is in. */
  store: string
}>()
const emit = defineEmits<{ go: [route: PlatformRoute] }>()
/** Today and the day before it: what a reader back in the morning asks about. */
const DAYS = 2
const MOST_DAYS = 7
const ROWS = 5
const { t, locale } = useI18n()
const spaces = useSpaceNames()
const now = useMinuteClock()
const id = useId()

const days = ref(DAYS)
/** The days opened whole, by their dates. */
const whole = ref<readonly string[]>([])
const { failed, load, read, restart, stateOf } = useHomeRead((signal) =>
  fetchOutcomes({ days: days.value, rows: ROWS, space: props.space, whole: whole.value }, signal),
)
watch(
  () => props.space,
  () => {
    days.value = DAYS
    whole.value = []
    restart()
  },
)

const counted = (ended: Ended, joint: string) =>
  ENDS.filter((end) => ended[end] > 0)
    .map((end) => t(`home.ended.${end}`, { n: ended[end] }))
    .join(joint)
const named = (day: string) => {
  const today = new Date(now.value)
  if (day === localDay(today)) return t('home.today')
  if (day === localDay(shiftDays(today, -1))) return t('home.yesterday')
  return daysWords(day, day, locale.value)
}
function wayOf(day: string, left: number) {
  if (whole.value.includes(day)) return { open: true, words: t('home.dayFold') }
  return left ? { open: false, words: t('home.dayWhole', { n: left }) } : null
}
const told = computed(() =>
  (read.value?.days ?? []).map(({ day, ended, left, rows }) => ({
    day,
    heading: `${id}-${day}`,
    name: named(day),
    rows: rows.map((row) => {
      const space_key = row.reference.slice(0, row.reference.lastIndexOf('-'))
      const space_ref = { data_scope_id: props.store, space_key }
      const under = counted(row.under, ', ')
      return {
        key: row.reference,
        at: row.at,
        category: row.came_to === 'filed' ? null : row.came_to,
        facts: [
          row.came_to === 'filed' ? t('home.event.goal') : '',
          under && t('home.under', { ended: under }),
          row.reference,
          props.space === null ? spaceName(spaces.value, space_ref) : '',
        ],
        route: planningTargetRoute({ reference: row.reference, space_ref, writable: true }),
        title: row.title,
      }
    }),
    totals: counted(ended, ' · '),
    /** The way to the rows it holds back, or back from them; none where it holds none back. */
    way: wayOf(day, left),
  })),
)
const earlier = computed(() => read.value?.more === true && days.value < MOST_DAYS)

/** Opens a day whole, or folds it back to what moved most; its button stays under the press. */
function turn(day: string) {
  whole.value = whole.value.includes(day)
    ? whole.value.filter((each) => each !== day)
    : [...whole.value, day]
  void load(true)
}
function addDay() {
  days.value += 1
  void load(true)
}
const again = () => void load(true)
const state = computed(() => stateOf(told.value.length))
defineExpose({ refresh: load })
</script>

<template>
  <HomeState
    form="rows"
    room="outcomes"
    :state="state"
    :empty="t('home.eventsEmpty')"
    :failure="t('home.eventsFailed')"
    @retry="load"
  >
    <div class="home-panel">
      <section
        v-for="day in told"
        :key="day.day"
        data-part="day"
        :aria-labelledby="day.heading"
      >
        <header class="day-head">
          <SectionHeading
            :id="day.heading"
            as="h3"
            rank="group"
            >{{ day.name }}</SectionHeading
          >
          <span
            class="day-totals"
            data-part="totals"
            >{{ day.totals }}</span
          >
        </header>
        <ul class="home-list">
          <li
            v-for="row in day.rows"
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
          v-if="day.way"
          data-part="whole-day"
          :aria-expanded="day.way.open"
          @click="turn(day.day)"
          >{{ day.way.words }}</HomeMore
        >
      </section>
      <HomeMore
        v-if="earlier && !failed"
        data-part="more-events"
        @click="addDay"
        >{{ t('home.dayBefore') }}</HomeMore
      >
    </div>
    <ResultNotice
      v-if="failed"
      @retry="again"
      >{{ t('home.eventsFailed') }}</ResultNotice
    >
  </HomeState>
</template>

<style scoped src="./home-list.css"></style>
<style scoped>
/* A day's name and what it came to stand on a step over its rows, as a group's name in Settings
   does: on the page's own ground they were words between two boxes. */
.day-head {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-3);
  align-items: baseline;
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface-muted);
}

.day-totals {
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
