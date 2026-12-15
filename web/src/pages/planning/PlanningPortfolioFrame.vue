<script setup lang="ts">
/**
 * Every space, to choose where to work.
 *
 * It is the page of «All spaces», and it is also the answer to an address that
 * names a space this workstation does not have: that address can never load,
 * so instead of a panel offering «Retry», the page says which space is
 * missing and lays out the ones that exist, each a click away.
 *
 * With no space at all its empty state offers to create the first one, where the main store
 * can be written (`data-part="create-first"`), and names the projects in no space under it,
 * which are every registered one.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import PlanningPortfolio from '@/pages/planning/PlanningPortfolio.vue'

import { useSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'
import UnplacedProjects from '@/features/space-window/UnplacedProjects.vue'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformPlanningReady } from '@/shared/api/platformPlanningTypes.ts'
import { uiUnavailable } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  portfolio: PlatformUiState<PlatformPlanningReady>
  /** The key of the space the address named and this workstation does not have. */
  missingSpace?: string | null
}>()
const emit = defineEmits<{
  'open-space': [space: PlanningSpaceRef]
  'requests': [scope: QuestionScope | null, section?: 'results']
  'retry': []
}>()
const { t } = useI18n()
const spaceWindow = useSpaceWindow()
/** With no space at all, the empty state offers the first one where the main store is writable. */
const createFirst = computed(
  () => props.portfolio.status === 'empty' && (spaceWindow?.creatable() ?? false),
)
const newSpace = () => spaceWindow?.create()

const missingState = computed(() =>
  props.missingSpace
    ? uiUnavailable(t('platform.planning.spaceMissing', { space: props.missingSpace }))
    : null,
)
</script>

<template>
  <main
    class="planning-frame"
    tabindex="-1"
    data-scroll-owner="planning-portfolio"
    :aria-label="t('platform.modules.planning')"
  >
    <div class="planning-frame-content">
      <div
        v-if="missingState"
        class="planning-missing-space"
      >
        <PlatformStatePanel
          :state="missingState"
          :retryable="false"
        />
      </div>
      <PlatformStatePanel
        :state="portfolio"
        :empty-description="t('platform.planning.noSpacesDetail')"
        @retry="emit('retry')"
      >
        <template
          v-if="portfolio.status === 'empty'"
          #action
        >
          <VButton
            v-if="createFirst"
            variant="primary"
            data-part="create-first"
            @click="newSpace"
            >{{ t('spaceWindow.createFirst') }}</VButton
          >
          <VButton
            variant="text"
            data-part="primary-results"
            flush
            @click="emit('requests', null, 'results')"
            >{{ t('platform.planning.results') }}</VButton
          >
          <UnplacedProjects :hint="false" />
        </template>
        <template #default="{ payload }">
          <PlanningPortfolio
            :spaces="payload.spaces"
            @requests="(asked, section) => emit('requests', asked, section)"
            @open-space="(space) => emit('open-space', space)"
          />
        </template>
      </PlatformStatePanel>
    </div>
  </main>
</template>

<style scoped src="./planning-frame.css"></style>
