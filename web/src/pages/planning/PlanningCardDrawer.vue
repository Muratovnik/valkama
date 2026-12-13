<script setup lang="ts">
/**
 * The panel a card stands in, with a document opened from the card standing beside it when
 * the window has room for both and the board. The card's own width is the panel's business;
 * the document's is its own.
 */
import { useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useEventListener } from '@vueuse/core'

import DocumentViewer from '@/widgets/document-viewer/components/DocumentViewer.vue'
import { useDocumentPane } from '@/widgets/document-viewer/composables/useDocumentPanes.ts'

import {
  BOARD_ROOM_BESIDE_DOCUMENT,
  INSPECTOR_DRAWER_STORAGE_KEY,
} from '@/shared/lib/shellLayout.ts'
import { overlayTop } from '@/shared/ui/overlayStack.ts'
import ResizableInspector from '@/shared/ui/ResizableInspector.vue'
import { provideContentReplaced, useOverlayFocus } from '@/shared/ui/useOverlayFocus.ts'

const props = defineProps<{
  contentKey: string
  label: string
  open: boolean
  embedded?: boolean
}>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const documentBeside = props.embedded ? null : useDocumentPane('card', () => props.label)

// A card in a tab still owns the keys used to read it. The next Tab after
// its last control continues into the rest of the workspace.
const reader = useTemplateRef('reader')
const { focusSurface, stopWaiting, trapFocus } = useOverlayFocus({
  active: () =>
    Boolean(reader.value?.checkVisibility({ visibilityProperty: true })) && overlayTop() === null,
  isDrawer: () => true,
  embedded: true,
  surface: () => reader.value,
})
if (props.embedded) {
  useEventListener(reader, 'keydown', trapFocus)
  useEventListener(reader, 'pointerdown', stopWaiting)
  provideContentReplaced(() => void focusSurface())
  watch([reader, () => props.contentKey], ([surface]) => {
    if (surface && !document.activeElement?.closest('[data-workspace-tabs]')) void focusSurface()
  })
}
</script>

<template>
  <section
    v-if="embedded && open"
    ref="reader"
    class="drawer"
    tabindex="-1"
    :aria-label="label"
  >
    <slot />
  </section>
  <ResizableInspector
    v-else-if="documentBeside"
    surface-class="drawer"
    :content-key="contentKey"
    :open="open"
    :label="label"
    :resize-label="t('workItem.resize')"
    :storage-key="INSPECTOR_DRAWER_STORAGE_KEY"
    :pane="documentBeside.pane"
    :pane-room="BOARD_ROOM_BESIDE_DOCUMENT"
    allow-page-pointer
    @close="emit('close')"
    @pane-close="documentBeside.close"
    @pane-fit="documentBeside.stand"
  >
    <slot />
    <template #pane>
      <DocumentViewer
        v-if="documentBeside.view"
        :view="documentBeside.view"
        beside
      />
    </template>
  </ResizableInspector>
</template>

<style scoped>
.drawer {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}
</style>
