<script setup lang="ts">
/**
 * The home page: what waits for the owner first and what was opened last beside it, then every
 * space, then what came to an end lately. Each block reads, waits, is empty and fails on its own.
 *
 * It is also the answer to an address that names a space this workstation does not have: that
 * address can never load, so the page says which space is missing over the spaces there are.
 */
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import HomeEvents from '@/pages/planning/home/HomeEvents.vue'
import HomeRecent from '@/pages/planning/home/HomeRecent.vue'
import HomeSpaces from '@/pages/planning/home/HomeSpaces.vue'
import HomeWaiting from '@/pages/planning/home/HomeWaiting.vue'
import { useHeldRow } from '@/pages/planning/home/useHeldRow.ts'

import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformPlanningReady } from '@/shared/api/platformPlanningTypes.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { uiUnavailable } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'

const props = defineProps<{
  portfolio: PlatformUiState<PlatformPlanningReady>
  /** The main store, whose history the events are. */
  store: string | null
  /** The key of the space the address named and this workstation does not have. */
  missingSpace?: string | null
}>()
const emit = defineEmits<{
  'go': [route: PlatformRoute]
  'open-space': [space: PlanningSpaceRef]
  'retry': []
}>()
const { t } = useI18n()
const events = ref<InstanceType<typeof HomeEvents> | null>(null)
useHeldRow(useTemplateRef<HTMLElement>('page'), useTemplateRef<HTMLElement>('content'))
const missingState = computed(() =>
  props.missingSpace
    ? uiUnavailable(t('platform.planning.spaceMissing', { space: props.missingSpace }))
    : null,
)
defineExpose({ refresh: () => events.value?.refresh() })
</script>

<template>
  <main
    ref="page"
    class="planning-frame"
    tabindex="-1"
    data-scroll-owner="home"
    :aria-label="t('platform.modules.planning')"
  >
    <div
      ref="content"
      class="planning-frame-content home"
    >
      <PlatformStatePanel
        v-if="missingState"
        :state="missingState"
        :retryable="false"
      />
      <div class="home-top">
        <HomeWaiting @go="emit('go', $event)" />
        <HomeRecent @go="emit('go', $event)" />
      </div>
      <HomeSpaces
        :portfolio="portfolio"
        @open-space="(space) => emit('open-space', space)"
        @retry="emit('retry')"
      />
      <HomeEvents
        ref="events"
        :store="store"
        @go="emit('go', $event)"
      />
    </div>
  </main>
</template>

<style scoped src="../planning-frame.css"></style>
<style scoped>
.planning-frame {
  container: home / inline-size;
}

.home {
  /* Room for a row held where it was (`useHeldRow`), past the end of what there is to scroll. */
  --held-scroll: 0px;

  gap: var(--space-8);
  min-height: calc(100% + var(--held-scroll));
  padding-block-start: var(--space-4);
}

/* What waits takes two parts of three. Narrower than both need, they stand one under another. */
.home-top {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-8) var(--space-6);

  @container home (width >= 900px) {
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  }
}
</style>
