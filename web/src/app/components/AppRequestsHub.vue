<script setup lang="ts">
/**
 * The questions waiting for an answer, every space's or one scope's (`scope`), with a document
 * opened from one standing beside them.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import DocumentViewer from '@/widgets/document-viewer/components/DocumentViewer.vue'
import { useDocumentPane } from '@/widgets/document-viewer/composables/useDocumentPanes.ts'

import InputRequestsHub from '@/features/input-requests/components/InputRequestsHub.vue'
import type { PendingCount } from '@/features/input-requests/composables/useInputRequests.ts'
import SpaceChanges from '@/features/session-open/SpaceChanges.vue'
import TurnResults from '@/features/session-open/TurnResults.vue'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { provideOverlayScope } from '@/shared/ui/overlayScope.ts'

const props = defineProps<{
  open: boolean
  initialSection?: 'questions' | 'results'
  primaryScopeId?: string
  scope?: QuestionScope | null
  suspended?: boolean
}>()
const emit = defineEmits<{
  all: []
  close: []
  count: [value: PendingCount | null]
  open: [route: PlatformRoute]
  select: [target: PlanningTarget]
}>()

provideOverlayScope(() => Boolean(props.suspended))
const { t } = useI18n()
// Neither the journal nor the turn receipts can be read for an attached store.
const outside = computed(() =>
  Boolean(props.scope?.space && props.scope.space.data_scope_id !== props.primaryScopeId),
)
const resultLabel = ref('')
const results = ref<InstanceType<typeof TurnResults> | null>(null)
const changes = ref<InstanceType<typeof SpaceChanges> | null>(null)
function refreshResults() {
  results.value?.refresh()
  changes.value?.refresh()
}
const summary = computed(() =>
  outside.value ? t('requests.hub.resultsUnavailable') : resultLabel.value,
)
const documentBeside = useDocumentPane('hub', () => t('requests.title'))
</script>

<template>
  <InputRequestsHub
    :open="open"
    :scope="scope"
    :initial-section="initialSection"
    :results-label="summary"
    :results-outside="outside"
    :pane="documentBeside.pane"
    @all="emit('all')"
    @close="emit('close')"
    @select="(target) => emit('select', target)"
    @open="(route) => emit('open', route)"
    @count="(count) => emit('count', count)"
    @refresh-results="refreshResults"
    @pane-close="documentBeside.close"
    @pane-fit="documentBeside.stand"
  >
    <template #results>
      <p
        v-if="outside"
        role="status"
      >
        {{ t('requests.hub.resultsOnlyPrimary') }}
      </p>
      <SpaceChanges
        v-if="open && !outside && scope?.space"
        ref="changes"
        :scope="scope"
        @open="(route) => emit('open', route)"
      />
      <TurnResults
        v-if="open && !outside"
        ref="results"
        :scope="scope ?? null"
        @summary="resultLabel = $event"
      />
    </template>
    <template #pane>
      <DocumentViewer
        v-if="documentBeside.view"
        :view="documentBeside.view"
        beside
      />
    </template>
  </InputRequestsHub>
</template>
