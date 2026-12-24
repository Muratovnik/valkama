<script setup lang="ts">
/**
 * What happened lately in the main store, the newest first, as one of two lists: the ends of
 * work, each task once, or how the work goes, one row for one write to a task. A choice narrows
 * it to one space, and the rest of a list opens in place. It is read again in the background; a
 * read that fails then changes nothing, since what is on show is still what happened.
 */
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import HomeBlock from '@/pages/planning/home/HomeBlock.vue'
import HomeRow from '@/pages/planning/home/HomeRow.vue'
import { useEventsChoice } from '@/pages/planning/home/useEventsChoice.ts'

import { ACTIVITY_KINDS, fetchActivity } from '@/shared/api/activityApi.ts'
import type { ActivityEvent } from '@/shared/api/activityApi.ts'
import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { spaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import { useBackgroundRefresh } from '@/shared/lib/useBackgroundRefresh.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import ResultNotice from '@/shared/ui/ResultNotice.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  /** The main store, which every event is in; null until the context names it. */
  store: string | null
}>()
const emit = defineEmits<{ go: [route: PlatformRoute] }>()
const SHOWN = 7
const STEP = 20
/** Further back a task's own history is the place to read. */
const MOST = SHOWN + 4 * STEP
/** The choice of every space; no key of a space is empty. */
const EVERY = ''
const { t } = useI18n()
const spaces = useSpaceNames()
const own = computed(() => spaces.value.filter((space) => space.data_scope_id === props.store))
const { kind, space } = useEventsChoice((key) => own.value.some((one) => one.space_key === key))

const list = useTemplateRef<HTMLUListElement>('list')
/** The rows on show and the one past them, which says whether there is more. */
const read = ref<{ count: number; events: ActivityEvent[] } | null>(null)
const failed = ref(false)
/** How many rows the next read asks for, which a press raises and a refresh keeps. */
let wanted = SHOWN
let request: AbortController | undefined

async function load() {
  if (document.visibilityState === 'hidden') return
  request?.abort()
  const { signal } = (request = new AbortController())
  const count = wanted
  failed.value = false
  try {
    const asked = { count: count + 1, kind: kind.value, space: space.value }
    const events = await fetchActivity(asked, signal)
    if (!signal.aborted) read.value = { count, events }
  } catch {
    // A refresh that fails leaves what is on show; a press for more says it brought none.
    if (!signal.aborted) failed.value = count > (read.value?.count ?? 0)
  }
}
void load()
useBackgroundRefresh(() => void load())
onBeforeUnmount(() => request?.abort())
watch([kind, space], () => {
  read.value = null
  wanted = SHOWN
  void load()
})

const kinds = computed(() =>
  ACTIVITY_KINDS.map((value) => ({ value, label: t(`home.eventsKind.${value}`) })),
)
const places = computed(() => [
  { value: EVERY, label: t('platform.scope.global') },
  ...own.value.map(({ name, space_key }) => ({ value: space_key, label: name })),
])
const place = computed({
  get: () => space.value ?? EVERY,
  set: (next: string) => (space.value = next === EVERY ? null : next),
})

const rows = computed(() =>
  props.store === null
    ? []
    : (read.value?.events ?? []).slice(0, read.value?.count).map((event) => {
        const { action, at, event_id, goal_or_stage, reference, state_category, title } = event
        const space_key = reference.slice(0, reference.lastIndexOf('-'))
        const space_ref = { data_scope_id: props.store ?? '', space_key }
        const category = action === 'transitioned' ? state_category : null
        const what = action === 'created' && goal_or_stage ? 'goal' : action
        return {
          key: event_id,
          at,
          category,
          facts: [
            category ? '' : t(`home.event.${what}`),
            reference,
            space.value === null ? spaceName(spaces.value, space_ref) : '',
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
  await load()
  await nextTick()
  if (!more.value) placeFocus(list.value?.children[from]?.querySelector('a'))
}
const state = computed(() => {
  if (read.value === null && failed.value) return 'failed'
  if (read.value === null || props.store === null) return 'loading'
  return rows.value.length ? 'ready' : 'empty'
})
const empty = computed(() => t(kind.value === 'course' ? 'home.courseEmpty' : 'home.eventsEmpty'))
defineExpose({ refresh: load })
</script>

<template>
  <HomeBlock
    form="rows"
    :title="t('home.events')"
    :state="state"
    :empty="empty"
    :failure="t('home.eventsFailed')"
    @retry="load"
  >
    <template #action>
      <div class="events-choice">
        <ChoiceSelect
          v-if="own.length > 1"
          v-model="place"
          class="events-space"
          size="compact"
          :label="t('home.eventsSpace')"
          :options="places"
        />
        <SegmentedControl
          v-model="kind"
          size="compact"
          :label="t('home.eventsKind.label')"
          :options="kinds"
        />
      </div>
    </template>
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
      class="events-more"
      variant="text"
      size="compact"
      data-part="more-events"
      @click="showMore"
      >{{ t('home.eventsMore') }}</VButton
    >
  </HomeBlock>
</template>

<style scoped src="./home-list.css"></style>
<style scoped>
.events-choice {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

/* A long name is cut within the block. */
.events-space {
  min-width: 0;
  max-width: 100%;
}

.events-more {
  justify-self: start;
}
</style>
