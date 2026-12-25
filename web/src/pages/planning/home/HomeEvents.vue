<script setup lang="ts">
/**
 * What happened in the main store, as one of three lists: what the work came to by the day, what
 * the agents answered, or how the work goes. A choice narrows each to one space. A list left for
 * another is kept as it was read: read anew at each turn of the switch, it stood empty first.
 */
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import HomeBlock from '@/pages/planning/home/HomeBlock.vue'
import HomeCourse from '@/pages/planning/home/HomeCourse.vue'
import HomeOutcomes from '@/pages/planning/home/HomeOutcomes.vue'
import HomeReplies from '@/pages/planning/home/HomeReplies.vue'
import HomeState from '@/pages/planning/home/HomeState.vue'
import { EVENT_LISTS, useEventsChoice } from '@/pages/planning/home/useEventsChoice.ts'

import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { useSpaceNames } from '@/shared/lib/spaceNames.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import { vHoldPlace } from '@/shared/ui/holdPlace.ts'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'

const props = defineProps<{
  /** The main store, which every event is in; null until the context names it. */
  store: string | null
}>()
const emit = defineEmits<{ go: [route: PlatformRoute] }>()
/** The choice of every space; no key of a space is empty. */
const EVERY = ''
const LISTS = { outcomes: HomeOutcomes, replies: HomeReplies, course: HomeCourse }
const { t } = useI18n()
const spaces = useSpaceNames()
const own = computed(() => spaces.value.filter((space) => space.data_scope_id === props.store))
const { kind, space } = useEventsChoice((key) => own.value.some((one) => one.space_key === key))
const list = useTemplateRef<{ refresh: () => void }>('list')

const kinds = computed(() =>
  EVENT_LISTS.map((value) => ({ value, label: t(`home.eventsKind.${value}`) })),
)
const places = computed(() => [
  { value: EVERY, label: t('platform.scope.global') },
  ...own.value.map(({ name, space_key }) => ({ value: space_key, label: name })),
])
const place = computed({
  get: () => space.value ?? EVERY,
  set: (next: string) => (space.value = next === EVERY ? null : next),
})
/** What the block tells, as one word: another choice keeps the page where it stands. */
const shown = computed(() => `${kind.value} ${place.value}`)
defineExpose({ refresh: () => list.value?.refresh() })
</script>

<template>
  <HomeBlock
    v-hold-place="shown"
    :title="t('home.events')"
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
    <KeepAlive v-if="store">
      <component
        :is="LISTS[kind]"
        ref="list"
        :space="space"
        :store="store"
        @go="emit('go', $event)"
      />
    </KeepAlive>
    <HomeState
      v-else
      empty=""
      failure=""
      form="rows"
      state="loading"
      :room="kind"
    />
  </HomeBlock>
</template>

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
</style>
