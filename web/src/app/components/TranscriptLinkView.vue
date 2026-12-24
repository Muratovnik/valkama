<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TranscriptLink } from '@/app/composables/useTranscriptLinks.ts'

import PlanningCardOverlay from '@/pages/planning/PlanningCardOverlay.vue'

import DocumentViewer from '@/widgets/document-viewer/components/DocumentViewer.vue'
import { useDocumentView } from '@/widgets/document-viewer/composables/useDocumentView.ts'
import InspectorCommitContent from '@/widgets/work-item-inspector/components/InspectorCommitContent.vue'

import type { PlatformContextReady } from '@/shared/api/platformApiTypes.ts'
import type { EntityRef } from '@/shared/api/platformEntityRef.ts'
import { planningWorkItemEntity, planningWorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import type { OperatingScope, PlatformRoute } from '@/shared/api/platformRoute.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'

const props = defineProps<{
  context: PlatformContextReady | null
  link: TranscriptLink
  primary: string | null
  scope: OperatingScope
  openings?: number
}>()
const emit = defineEmits<{
  close: []
  go: [route: PlatformRoute]
  navigate: [link: TranscriptLink]
  notice: [message: string]
}>()
const { t } = useI18n()
const card = useTemplateRef<InstanceType<typeof PlanningCardOverlay>>('card')
const entity = ref(props.link.kind === 'item' ? planningWorkItemEntity(props.link.item) : undefined)
function show(next?: EntityRef) {
  const item = planningWorkItemRef(next)
  if (!item) {
    emit('close')
    return
  }
  entity.value = next
  emit('navigate', { kind: 'item', item })
}

const view = props.link.kind === 'document' ? useDocumentView() : null
if (view && props.link.kind === 'document') {
  const { path, project, suffix } = props.link.document
  view.open({ path, project, suffix })
  watch(view.place, (place) => {
    if (place) {
      emit('navigate', { kind: 'document', document: { ...place, line: null } })
    } else {
      emit('close')
    }
  })
}

const reader = useTemplateRef('reader')
const named = computed(() =>
  view && props.openings
    ? {
        'role': 'region',
        'aria-label': t('documentLinks.viewer.label', { title: view.title.value }),
      }
    : {},
)
// An already open file keeps its reading position, including an outstanding
// read. A second press on its link should still hand the keyboard back to it.
watch(
  () => props.openings,
  () => {
    const panel = reader.value
    if (panel && !panel.closest('[inert]'))
      placeFocus(panel.querySelector<HTMLElement>('[data-pane-title]'), { preventScroll: true })
  },
  { flush: 'post' },
)

const dirty = computed(() => card.value?.dirty ?? false)
function close() {
  if (card.value) card.value.close()
  else emit('close')
}
defineExpose({ close, dirty })
</script>
<template>
  <div
    ref="reader"
    class="linked-reader"
    v-bind="named"
  >
    <PlanningCardOverlay
      v-if="link.kind === 'item'"
      ref="card"
      :entity="entity"
      :context="context"
      :scope="scope"
      :primary-write-scope-id="primary"
      embedded
      @entity="show"
      @go="(next) => emit('go', next)"
      @notice="(message) => emit('notice', message)"
    />
    <DocumentViewer
      v-else-if="view"
      :view="view"
      embedded
      beside
    />
    <InspectorCommitContent
      v-else-if="link.kind === 'commit'"
      class="linked-commit"
      :commit="link.commit"
      :item="link.item"
      :space="link.space"
    />
  </div>
</template>

<style scoped>
.linked-reader {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  container: overlay / inline-size;
}

.linked-commit {
  padding: var(--space-dialog-inset);
}
</style>
